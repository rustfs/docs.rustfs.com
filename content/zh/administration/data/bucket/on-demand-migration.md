---
title: "按需迁移"
description: "在读取未命中或执行回填时，将外部源中缺失的对象拉取至 RustFS 存储桶，并以 Cloudflare R2 为例演示完整操作。"
---

本页介绍按需迁移的工作机制、前置准备，并以 Cloudflare R2 为例演示完整的迁移实操。

如果源端为 MinIO，请先比较[迁移方式和回滚条件](/zh/reference/minio-migration)。

## 1. 概述

按需迁移是一种入站拉取机制。当客户端读取本地存储桶中不存在的对象键时，RustFS 会从已配置的外部源读取该对象，返回给客户端并持久化到本地。你也可以启动回填任务，主动拉取尚未被客户端访问的对象键。如启用表单所示，RustFS 不会在源端写入或删除对象；如迁移页面所示，RustFS 中新增的 `PUT` 和 `DELETE` 操作不会同步回源端，源端后续的变更也不会覆盖已落盘的本地副本。按需迁移并非持续同步复制。

| 目标 | 适用功能 |
| --- | --- |
| 从下文列出的提供方将对象拉取至 RustFS（读取未命中时或通过回填） | 按需迁移 |
| 将 RustFS 存储桶中的对象版本推送至另一个存储桶 | [存储桶复制](./replication.md) |
| 在部署之间同步站点配置和身份数据 | [站点复制](/zh/operations/high-availability/site-replication) |

[存储桶复制](./replication.md)面向对象版本的出站复制，且要求源存储桶与目标存储桶均启用版本控制；而按需迁移在对象键落盘本地后，便不再跟踪源端变化。

**Source connection** → **Provider** 中列出了支持的源类型（下方名称保留控制台英文原文）。Google Cloud Storage 提供 HMAC 与 Native 两项：

1. Amazon S3
2. S3-compatible storage
3. MinIO
4. RustFS
5. Cloudflare R2
6. Google Cloud Storage (HMAC)
7. Azure Blob Storage (Native)
8. Google Cloud Storage (Native)

![RustFS 控制台按需迁移的 Provider 菜单，列出 Amazon S3、S3-compatible storage、MinIO、RustFS、Cloudflare R2、Google Cloud Storage (HMAC)、Azure Blob Storage (Native) 和 Google Cloud Storage (Native)](./images/rustfs-console-on-demand-migration-source-providers.png)

如果需要列表之外的提供方，请向 [RustFS 仓库](https://github.com/rustfs/rustfs) 提交拉取请求，以便官方审核。

:::warning[避免形成复制环路]

切勿将当前本地存储桶已配置的复制目标存储桶，再次设为按需迁移的源端。

:::

:::note[启用源不会立即迁移数据]

**Migration active** 仅表示存储桶已关联迁移源。在客户端读取缺失对象键或手动启动回填前，运行时迁移计数将保持为 0。

:::

## 2. 要求

- 已安装的 RustFS 实例。参阅 [Linux 快速入门](/zh/installation/linux/quick-start) 完成 RustFS 安装、控制台登录与存储桶创建。本次实操使用 Console v1.0.3，端口为 `9001`。
- 读取本地存储桶的主机上已安装 RustFS CLI [`rc`](/zh/operations/rc)。
- 用于本示例的 [Cloudflare R2](https://developers.cloudflare.com/r2/) 存储桶。

## 3. 迁移

本节以 **Cloudflare R2 作为示例**。从概述列表中的其他提供方迁移时，流程完全相同：创建空的本地存储桶、启用按需迁移、选择 **Provider**、点击 **Test connection**、点击 **Enable migration**，随后即可在 GET 未命中时或通过回填拉取对象。随提供方变化的仅是端点、凭证与存储桶字段。

本页截图中的 R2 账户 ID 和访问密钥均已替换为占位符，终端提示符中的主机为 `localhost`。

下方凭证和端点仅适用于 Cloudflare R2 示例。如使用列表中的其他提供方，请在相同的控制台字段中填写对应系统的端点、只读凭证及存储桶名称。

- 控制台支持 **On-demand migration（按需迁移）**。本次实操使用 Console v1.0.3，端口为 `9001`。
- 控制台账号拥有打开本地存储桶 **Settings** 的权限。
- 读取本地存储桶的主机上已安装 RustFS CLI [`rc`](/zh/operations/rc)。
- 可读取源存储桶对象的 Cloudflare R2 API 令牌（建议将令牌权限限定在该存储桶内）。本流程不使用 R2 存储桶的公共访问权限。
- 源存储桶的 R2 S3 端点 `https://<account-id>.r2.cloudflarestorage.com`。若存储桶配置了特定管辖区域（jurisdiction），请直接从 R2 控制台复制对应端点。

将 `rc` 指向本地 RustFS 的 S3 API，切勿指向 R2：

```bash
rc alias set rustfs http://localhost:9000 <your-access-key> <your-secret-key> --region us-east-1 --bucket-lookup path
```

本次实操的本地存储桶为 `migration`，R2 存储桶为 `dl-rustfs`。`migration` 已启用版本控制，对象锁定处于关闭状态。启用按需迁移不依赖对象锁定，本次示例也未将版本控制作为启用前提；但启用版本控制后，本地写入的删除标记会屏蔽源端的同名对象键。

:::warning[使用只读的源令牌]

请创建仅具备源存储桶读取权限、无写入或删除权限的 R2 令牌。如表单提示所示，RustFS 会保存秘密密钥，且不会将其明文回显至控制台。

:::

### 1. 创建空的本地存储桶

在控制台打开 **Browser** → **Buckets**，创建名为 `migration` 的存储桶并确认其中为空。准备关联源端时，进入该存储桶的 **Settings** 页面。

![RustFS 控制台 Browser 中，按需迁移前为空的 migration 存储桶](./images/rustfs-console-empty-bucket-before-on-demand-migration.png)

### 2. 打开按需迁移

1. 打开存储桶 `migration`，选择 **Settings**。
2. 选择 **Automation**。
3. 找到 **On-demand migration**。
4. 尚未配置时，选择 **Open migration settings** 或 **+ Enable on-demand migration**。已经启用时，选择 **Manage migration**。

本次实操中，未配置页面会说明还没有迁移源，并提供 **+ Enable on-demand migration**。

![尚未配置源时的 RustFS 按需迁移页，页面上有 Enable on-demand migration](./images/rustfs-console-enable-on-demand-migration.png)

源启用之后，**Automation** 会显示 **Migration active** 和 **Manage migration**。

![RustFS 控制台中 migration 存储桶的 Automation 设置，按需迁移已处于活动状态](./images/rustfs-console-bucket-automation-on-demand-migration.png)

### 3. 将存储桶指向 Cloudflare R2

在 **Enable on-demand migration** 表单中按如下配置填写。请将账户 ID 和密钥替换为你的 R2 令牌；若令牌无需会话令牌，请将对应字段留空。**Local prefix** 留空即可映射整个源端命名空间。本次保存的配置未添加额外前缀（**All keys**、**No added prefix**）。

| 字段 | 本次实操的值 |
| --- | --- |
| Source | Cloudflare R2 |
| Endpoint | `https://<account-id>.r2.cloudflarestorage.com` |
| Region | `us-east-1`（表单也接受 `auto`） |
| Source Bucket | `dl-rustfs` |
| Addressing style | Automatic |
| Access Key | R2 访问密钥 ID |
| Secret Key | R2 秘密密钥 |
| Session token | 空 |
| Local prefix | 空 |

![为 Cloudflare R2 源填写的启用按需迁移表单，端点和访问密钥已换成占位符](./images/rustfs-console-on-demand-migration-r2-source-form.png)

### 4. 测试连接并启用迁移

选择 **Test connection**。检查通过时显示 **Connection test passed**，并给出源存储桶中的一个样例对象键。然后选择 **Enable migration**。

![启用按需迁移对话框内的连接测试通过结果，其中包含一个样例对象键](./images/rustfs-console-on-demand-migration-connection-test-passed.png)

同一结果也会以顶部提示（toast）显示：

![按需迁移对话框上的连接测试通过 toast](./images/rustfs-console-on-demand-migration-connection-test-toast.png)

配置状态变为 **Migration active**。在发生读取或回填之前，**Runtime status** 中的已迁移对象和已迁移数据都为 0。**Latest job** 保持 **No backfill yet**。

![migration 存储桶的按需迁移已启用，运行时计数仍为 0](./images/rustfs-console-on-demand-migration-active-zero-runtime.png)

### 5. 用 rc cp 拉取单个对象

用 `rc` 读取本地存储桶。不要把这个请求发到 R2 端点。本次实操开始时本地存储桶仍为空，并拉取了一个缺失对象。第一次未命中会把对象返回给客户端，并写入本地。之后再读同一个键，由 RustFS 本地提供。

```bash
rc cp rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb /tmp/
```

```text
rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb -> /tmp/rustfs-nightly-2026-11-02.deb (71.34 MiB)
```

源存储桶中没有这个对象时，请改用你自己的键。终端记录了这次 `rc cp`，以及之后用 `rc ls` 查看本地 nightly 前缀。列表是对象已经在本地之后的前缀内容。上面这一条 `rc cp` 是 71.34 MiB 的单对象拉取。

![终端中 rc cp 在按需迁移期间通过本地 migration 存储桶拉取一个 71.34 MiB 对象](./images/rustfs-rc-cp-on-demand-migration-single-object.png)

Cloudflare 控制台中，作为源的同一个 nightly 前缀：

![作为按需迁移源的 Cloudflare R2 nightly 前缀对象列表](./images/rustfs-cloudflare-r2-nightly-objects-before-migration.png)

该控制台上的存储桶大小是 Cloudflare 统计的存储桶总量。本页后面的 RustFS 计数是这次迁移任务的结果。

单个对象拉取之后，控制台 **Browser** 会显示本地存储桶中的该对象：

![按需迁移读取之后，RustFS 控制台 Browser 中的 rustfs-nightly-2026-11-02.deb](./images/rustfs-console-browser-single-object-on-demand-migration.png)

### 6. 按前缀回填

**Start backfill** 会扫描源，并拉取本地还没有的键。本次对话框使用了这些设置：

| 选项 | 含义 | 本次实操的值 |
| --- | --- | --- |
| Source listing prefix | 只列出该前缀 | `artifacts/rustfs/packages/nightly/` |
| Existing local objects | 键已在本地时如何处理 | **Always skip** |
| Dry run | 只列出匹配对象，不排队、不写入 | 演练时打开，正式拉取时关闭 |

**Dry run（试运行）** 只列出匹配对象，不排队也不写入任何对象。确认前缀后，先关闭 **Dry run** 再拉取。

![启动后台回填对话框，前缀为 nightly，Existing local objects 为 Always skip，并且启用了 Dry run](./images/rustfs-console-on-demand-migration-backfill-dry-run.png)

以下为实操中记录的前缀列表节选。实测记录中第一行对象键被截断，完整键格式为 `artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-29.deb`。时间戳来自当时的记录，近似 UTC，完整列表长于此处节选。

```text
…ghtly-2026-10-29.deb
[2026-11-02 03:25:08]  70.36 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-30.deb
[2026-11-02 03:25:08]  70.65 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-31.deb
[2026-11-02 03:25:08]  71.15 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-01.deb
[2026-11-02 03:14:39]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb
[2026-11-02 03:25:08]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-latest.deb
```

回填正在写入对象时，控制台会显示已列出和已拉取的数量。源仍在扫描时，不显示完成百分比。

![回填进行中对话框，显示已列出对象、已拉取对象和已迁移数据](./images/rustfs-console-on-demand-migration-backfill-in-progress.png)

### 7. 先试运行，再回填源命名空间

**Source listing prefix** 留空，即扫描已配置的源命名空间。先做 **Dry run**，确认列出的范围，再关闭 **Dry run** 并启动回填。

这次实操中的一次试运行只列出了对象，没有拉取：

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 0 | 0 | 0 | 0 B |

![试运行结束后的后台回填，列出 128 个对象，拉取数量为 0](./images/rustfs-console-on-demand-migration-backfill-listed-only.png)

随后以前缀为空做的全量回填结果如下：

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 127 | 1 | 0 | 8.0 GiB |

![源命名空间的后台回填已完成，拉取 127 个对象，失败对象为 0](./images/rustfs-console-on-demand-migration-backfill-completed.png)

### 8. 验证存储桶

在按需迁移页面检查：

1. **Runtime status** — 已迁移对象和已迁移数据不再为 0，并且没有记录到拉取失败。
2. **Background backfill** — 最近一次任务显示列出、拉取、跳过和失败的数量。
3. **Browser** 和 `rc` — 像上面的终端记录那样用 `rc ls` 列出前缀，再用 `rc cp` 重新读取一个已在本地的键。

本次运行时面板显示 **Migrated data** 为 8.1 GiB，**Migrated objects** 为 128。最近一次回填为 Listed 128、Pulled 127、Skipped 1、Failed objects 0、Data 8.0 GiB。

![从 Cloudflare R2 拉取之后的按需迁移运行时状态和已完成回填](./images/rustfs-console-on-demand-migration-runtime-after-backfill.png)

实操结束后的存储桶列表中，`migration` 为 128 个对象、8.1 GiB：

![按需迁移之后，RustFS 控制台存储桶列表中的 migration 存储桶](./images/rustfs-console-bucket-list-after-on-demand-migration.png)

:::warning[本地副本不会跟随源端更新]

R2 上同名对象键的后续变更不会覆盖已迁移的本地对象。本地对该键的 `PUT` 写入不会回写至源端，且后续读取将优先命中本地版本而屏蔽源端对象。按需迁移并非持续同步复制。

:::

### 后续步骤

- 需要出站副本时，[配置存储桶复制](./replication.md)
- [安装并使用 rc](/zh/operations/rc)
- 需要同步站点配置和身份数据时，[配置站点复制](/zh/operations/high-availability/site-replication)
