---
title: "Veeam Backup & Replication 与 RustFS 集成"
description: "将 RustFS 配置为 Veeam 兼容 S3 的备份仓库，准备 Enterprise 或试用许可证开展 POC，并验证 Windows 备份与文件恢复。"
---

Veeam Backup & Replication（VBR）是一款企业级备份平台，支持将备份数据存放至兼容 S3 的对象存储。本页演示如何将 RustFS 注册为 VBR 对象存储仓库、通过 Veeam Agent 备份整台 Windows 计算机，并从备份中恢复文件。

前置条件：一台支持 HTTPS 访问的 RustFS 实例、一个专用于备份的存储桶、一台已安装 VBR 13 的 Windows 主机，以及包含对象存储备份功能的 Veeam 许可证。请从 [Veeam 官方下载页面](https://www.veeam.com/products/downloads.html)获取 VBR，并按照 [Veeam 系统要求](https://helpcenter.veeam.com/docs/vbr/userguide/system_requirements_backup_server.html?ver=13)规划备份服务器规格，切勿将小型实验虚拟机的配置当作正式部署标准。

:::note[许可证要求]

备份至兼容 S3 的对象存储属于 Veeam 企业级功能。生产环境需购买 Veeam Enterprise 版许可证或其他包含该功能的付费许可证。概念验证（POC）阶段可[申请免费的 30 天 Veeam Data Platform 试用许可证](https://www.veeam.com/products/data-platform-trial.html)，并在运行作业前完成安装。仅下载或安装 VBR 并不会自动启用该功能。在已验证环境中，Community Edition 虽可添加仓库，但在未安装相应许可证时无法运行对象存储备份作业。

:::

## 已验证配置

本页记录的实测使用 VBR **13.1.2.57**、RustFS **1.0.1**、Windows Agent 备份以及采用 **Direct** 连接模式的仓库，成功完成了一次备份作业与一次文件级恢复。这仅属于集成验证，并非 Veeam 官方认证，也未涵盖裸机恢复、保留策略强制执行或全部 Veeam 工作负载。测试中观察到的约 1 MiB 对象大小不代表固定的块大小承诺。

## 架构

```mermaid
flowchart LR
	Computer["Windows 计算机
	（Veeam Agent）"] -.->|管理 / TLS| VBR["VBR 服务器"]
	Computer -->|S3 / SigV4 HTTPS| Traefik["Ingress / TLS"]
	VBR -.->|仓库配置 / S3 HTTPS| Traefik
	Traefik --> RustFS["RustFS"]
	RustFS --> Bucket["veeam-repo
	（版本控制 + 对象锁定）"]
```

Direct 模式下，Agent 将备份数据发送至 RustFS，VBR 管理作业和仓库。网关模式则通过指定的网关或挂载服务器传输数据。实际传输数据的 Agent 或网关必须能够访问并信任 RustFS HTTPS 端点。参见 [Veeam Agent 连接模式](https://helpcenter.veeam.com/docs/vbr/userguide/agents_object_storage.html?ver=13)。本页使用的对象键前缀为 `veeam`，存储桶为 `veeam-repo`。

## 1. 准备存储桶和凭证

创建一个启用版本控制和对象锁定的专用存储桶。Veeam 不可变备份依赖对象锁定，而对象锁定要求预先启用版本控制：

```bash
rc bucket create <your-alias>/veeam-repo --with-lock
rc bucket version info <your-alias>/veeam-repo
```

以下为限定到该存储桶的初始权限策略，需结合所选的 Veeam 连接模式加以验证。存储桶级操作与对象级操作使用不同的资源范围。由于存储桶已提前创建，策略中省略了 `s3:CreateBucket`。请注意，这并非经过严格验证的最小权限策略：实验策略中包含依法保留（Legal Hold）管理以及绕过治理模式保留期的权限，上线生产前应逐项审核并移除多余权限。尤其是 `s3:BypassGovernanceRetention` 允许绕过治理模式保护，切勿假定持有该凭证的客户端无法删除受保护的对象版本。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject","s3:PutObject","s3:DeleteObject",
                 "s3:GetObjectVersion","s3:DeleteObjectVersion",
                 "s3:AbortMultipartUpload","s3:ListMultipartUploadParts",
                 "s3:PutObjectRetention","s3:GetObjectRetention",
                 "s3:PutObjectLegalHold","s3:GetObjectLegalHold",
                 "s3:BypassGovernanceRetention"],
      "Resource": ["arn:aws:s3:::veeam-repo/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket","s3:ListBucketVersions","s3:GetBucketLocation",
                 "s3:GetBucketVersioning","s3:GetBucketObjectLockConfiguration",
                 "s3:ListBucketMultipartUploads"],
      "Resource": ["arn:aws:s3:::veeam-repo"]
    }
  ]
}
```

```bash
rc admin policy create <your-alias> veeam-repo-rw <path-to-policy-file>
rc admin user add <your-alias> veeam <your-secret-key>
rc admin policy attach <your-alias> veeam-repo-rw --user veeam
```

Veeam 要求通过 HTTPS 访问兼容 S3 的对象存储，可使用 Traefik 或 Nginx 在 RustFS 前端终结 TLS。证书 SAN 必须覆盖端点主机名，且完整证书链必须受 VBR 服务器以及实际传输数据的 Agent 或网关信任。如使用私有 CA，请将其根 CA 证书安装至对应的受信任根证书存储区；切勿将终端服务器证书直接作为可信 CA 导入，也不要关闭证书校验。

不要在此专用备份存储桶上配置生命周期过期或归档迁移规则，备份保留期应统一交由 Veeam 管理。参见 [Veeam Agent 对象存储限制](https://helpcenter.veeam.com/docs/agentforwindows/userguide/backup_to_object_storage.html)。

## 2. 在 VBR 中添加 RustFS 仓库

在 VBR 控制台中，依次进入 **Backup Infrastructure → Backup Repositories → Add Repository → Object storage → S3 Compatible**：

1. Service point：填写 RustFS HTTPS 端点，Region：`us-east-1`。
2. Credentials：填写 `veeam` 访问密钥与秘密密钥。按架构图所示数据路径选择 **Direct**；如不适合直连则选择网关模式。
3. Bucket：`veeam-repo`，Folder：`veeam`。
4. 如果新建存储桶下尚无前缀，请先使用 S3 客户端在 `veeam/` 下创建一个占位对象，再点击 **Browse** 选择 Folder。
5. 若要测试不可变备份，请勾选 **Make backups immutable** 并单独验证对象保留期。仅在存储桶上开启对象锁定，并不等同于每份备份都自动具备不可变性。

![仓库向导：选择 veeam-repo、文件夹及可选的不可变备份设置](./images/veeam-repository-bucket.webp)

当 Veeam 提示自动创建存储桶因 Access Denied 失败时，选择 **Yes** 禁用自动创建存储桶并继续——存储桶早已存在，且该 IAM 用户按设计不具备创建存储桶的权限。

使用 Agent 备份时，还需按照 [Veeam 兼容 S3 仓库访问说明](https://helpcenter.veeam.com/docs/vbr/userguide/access_permissions.html?ver=13)配置 **Set Access Permissions → Security**。即使仓库显示为 Direct，选择 **Provided by the backup server** 仍会经由网关或挂载服务器中转数据。真正的 Direct 直连需要兼容的 IAM/STS 配置，或启用 **Agents share credentials to object storage repository**；后者会将仓库凭证下发给受保护主机，安全性较低，仅建议在隔离 POC 环境中按需使用。通用 IAM/STS 支持并不代表完全适配 Veeam 的凭证流程，投入生产前务必实际验证所选模式。

实测记录未明确记载 Security 选项，因此无法独立证明数据流完全绕过了网关。

添加成功后，仓库将以 **S3-compatible** 类型显示。Used Space 为 Veeam 统计的逻辑用量，并非 RustFS 侧的独立容量计量：

![RustFS 仓库以 S3-compatible 类型列于 Backup Repositories](./images/veeam-repository-added.webp)

## 3. 注册受保护的计算机

仅创建备份作业并不会自动安装 Veeam Agent，需通过保护组完成部署：

1. **Inventory → Physical and Cloud Infrastructure → Add protection group…**
2. 类型选择 **Individual computers**，使用真实主机名及 `HOSTNAME\user` 格式的本地管理员凭证添加目标主机。
3. 保持勾选 **Install Veeam Backup & Replication Agent**，然后点击 Apply。

:::warning[Windows UAC 远程限制]

请先排查主机名、凭证、网络连通性与防火墙。仅在确认为本地账户 UAC 远程令牌过滤导致失败时，管理员才应考虑将 `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System` 下的 `LocalAccountTokenFilterPolicy` 设为 `1`。该配置会向本地管理员授予提权后的远程令牌，并非通用的访问被拒修复手段。启用时应限制在可信管理网段、记录原始值，并在不再需要时及时恢复并确认 Agent 管理正常。参见 [Microsoft UAC 远程限制](https://learn.microsoft.com/en-us/troubleshoot/windows-server/windows-security/user-account-control-and-remote-restriction)。安装完成后，若 Backup agent 列显示 **Reboot required**，请重启目标主机。

:::

## 4. 运行备份作业

1. **Home → Backup Job → Windows computer…**
2. Computers：**From protection group**，Backup Mode：**Entire computer**。
3. Storage：Backup repository = **RustFS**，保留策略按需设置。
4. Finish 后，右键作业选择 **Start**。

作业完成后，作业列表显示 **Last Result: Success**，还原点出现在 **Home → Backups → Object Storage → RustFS Veeam Backup** 下：

![Windows Agent 备份作业的 Last Result 显示 Success](./images/veeam-backup-job-success.webp)

验证 RustFS 中的对象：

```bash
rc object find <your-alias>/veeam-repo/ | tail -1
```

测试在 `Veeam/Backup/veeam/Clients/{agent-id}/…` 下观察到数据对象。仅列出对象不能证明备份完整、还原点可用或已设置不可变保留期。

## 5. 恢复文件

1. **Home → Backups → Object Storage → RustFS Veeam Backup → <computer>**。
2. 右键还原点 → **Restore guest files…** → Browse。
3. 在 Backup Browser 中选择一个文件，将其恢复到目标文件夹，并核对内容。

![通过 Backup Browser 从 RustFS 备份中进行文件级恢复](./images/veeam-restore-complete.webp)

恢复成功且内容一致，验证的是该文件的备份至文件恢复流程，不代表所有还原点均可恢复。不可变备份 POC 还应检查保留模式和到期时间，并用受控测试数据验证保留期内无法删除受保护版本；不要对生产备份执行破坏性检查。

## 故障排查

| 现象 | 处理方法 |
|---|---|
| "Backup to object storage requires a valid Enterprise edition license" | 安装包含对象存储功能的许可证（试用或付费）；Community Edition 无法运行对象存储作业 |
| 作业报 "backup agent is missing" | 通过保护组登记机器（步骤 3）；作业向导不会推送安装 Agent |
| Agent 推送失败并报访问被拒 | 先排查凭证、主机名和防火墙；仅在确认为远程令牌过滤问题时再参考上方 UAC 警告 |
| Backup agent 列显示 "Reboot required" | 重启机器以完成 Agent 安装 |
| 控制台在开机后显示 HTTP 502 | Veeam 服务仍在启动；待 `VeeamBackupSvc` 和 PostgreSQL 服务处于 Running 后重试 |
| 向导中 Folder 列表为空 | Folder 选择器只列出现有前缀；先在前缀下创建一个占位对象，再 Browse |
| 仓库容量显示 N/A | SOSAPI 报告并非备份所必需；支持情况见 [rustfs/rustfs#1511](https://github.com/rustfs/rustfs/issues/1511) |

## 后续步骤

- [Veeam 官方下载](https://www.veeam.com/products/downloads.html)和 [POC 试用许可证](https://www.veeam.com/products/data-platform-trial.html)。
- [Veeam Agent 对象存储要求](https://helpcenter.veeam.com/docs/agentforwindows/userguide/backup_to_object_storage.html)。
- [RustFS 对象锁定](../../../administration/data/object/object-lock.md)和[存储桶版本控制](../../../administration/data/object/versioning.md)。
