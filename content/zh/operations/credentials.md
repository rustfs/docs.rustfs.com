---
title: "凭证管理"
description: "通过环境变量和密钥文件配置并轮换 RustFS 根凭证、设置节点间 RPC 密钥，以及使用兼容 MinIO 的环境变量别名。"
---

## 根凭证

RustFS 从以下变量读取根（管理员）凭证对：

```bash
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

如果两者均未提供，服务器会回退到内置默认值 `rustfsadmin` / `rustfsadmin`。

:::warning[选择安全的根凭证]

[AWS Signature Version 4（SigV4）](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-signing-elements.html)会将访问密钥嵌入以斜杠分隔的凭证作用域：

`<access-key>/<date>/<region>/<service>/aws4_request`

请勿在 `RUSTFS_ACCESS_KEY` 中使用 `/`，否则会导致访问密钥和凭证作用域被错误解析。建议访问密钥仅使用大写 ASCII 字母和数字（`A-Z`、`0-9`），这与 RustFS 自动生成的访问密钥格式一致。请勿直接使用未经转换的 Base64 输出作为访问密钥；请为 `RUSTFS_SECRET_KEY` 使用单独的强随机值。

默认的 `rustfsadmin` 凭证是公开且广为人知的。容器入口点会输出警告，但仍会启动。在将端口 9000/9001 暴露到 localhost 以外之前，请务必设置非默认凭证。此外，使用全默认凭证对运行的多节点集群**必须**设置 `RUSTFS_RPC_SECRET`（见下文），否则服务器会拒绝从默认密钥派生节点间 RPC 身份认证信息。

:::

## 基于文件的注入（Docker/Kubernetes Secrets）

除直接通过环境变量传入密钥外，也可以指定存放凭证的文件路径：

```bash
RUSTFS_ACCESS_KEY_FILE=/run/secrets/rustfs_access_key
RUSTFS_SECRET_KEY_FILE=/run/secrets/rustfs_secret_key
```

也可以使用等效的 CLI 标志（`--access-key-file`、`--secret-key-file`）。容器入口点会强制执行以下规则：

- 仅读取文件的**第一行**，并自动去除首尾空白及 CR 字符（兼容 CRLF 换行格式）；文件末尾有无换行符均可正常解析。
- 若为同一凭证同时设置环境变量和 `_FILE` 变量，服务将直接报错：`Set either RUSTFS_ACCESS_KEY or RUSTFS_ACCESS_KEY_FILE, not both.`
- 若凭证值为空、文件为空或文件不可读，服务会直接报错退出（退出码 1）。
- 文件包含默认值 `rustfsadmin` 时，会触发与直接变量相同的警告。

```yaml title="docker-compose example with secrets"
services:
  rustfs:
    image: rustfs/rustfs:latest
    environment:
      - RUSTFS_ACCESS_KEY_FILE=/run/secrets/rustfs_access_key
      - RUSTFS_SECRET_KEY_FILE=/run/secrets/rustfs_secret_key
    secrets:
      - rustfs_access_key
      - rustfs_secret_key
secrets:
  rustfs_access_key:
    file: ./secrets/access_key.txt
  rustfs_secret_key:
    file: ./secrets/secret_key.txt
```

## 轮换根凭证

集群中的所有节点都必须使用**相同的**根凭证对运行，除非显式设置 `RUSTFS_RPC_SECRET`，否则节点间 RPC 身份认证信息会由该凭证对派生。

:::note

以下步骤基于已验证的基础机制（环境变量/文件配置与滚动重启就绪探针）组合而成，属于标准运维流程；RustFS 目前尚未提供在线根凭证轮换 API 文档。

:::

1. 如果尚未设置，请在轮换**之前**显式设置 `RUSTFS_RPC_SECRET`（所有节点使用相同值）。这样可将节点间身份认证与凭证对解耦，使集群能够在滚动重启期间容忍节点暂时混用新旧根凭证。
2. 使用新的 `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY`（或 `_FILE` 变体指向的文件）更新**每个**节点上的环境文件/密钥。
3. **一次重启一个节点**，等待每个节点的端口 9000 上 `GET /health/ready` 返回 `200`，再重启下一个节点。
4. 更新所有使用旧凭证对的客户端、SDK 配置和自动化任务。
5. 验证：使用旧凭证签署请求，并确认请求被拒绝。

## RUSTFS_RPC_SECRET（节点间 RPC 身份认证）

分布式集群的节点使用共享密钥对内部 RPC 流量进行身份认证：

- 如果设置了 `RUSTFS_RPC_SECRET`，则直接使用该值。请在**每个节点上设置相同的值**。
- 如果未设置，则从当前访问密钥/秘密密钥对**派生**（HMAC）该密钥，因此所有节点必须共享相同的根凭证。
- 当秘密密钥为默认值 `rustfsadmin` 时，密钥派生会采取**安全失败（fail-closed）**策略：公开已知的密钥可被任意网络对等端推算出相同的 RPC 密钥，进而伪造节点间签名。在此配置下，必须显式设置 `RUSTFS_RPC_SECRET` 或配置非默认的 `RUSTFS_SECRET_KEY`，节点间 RPC 才能通过身份认证。

需要显式设置的情况：

- （临时或长期）使用默认根凭证的多节点集群；
- 轮换根凭证之前，以便在发布期间保持节点间身份认证稳定；
- 希望节点间身份认证独立于 S3 根凭证生命周期的环境。

```bash
# Same value on every node
RUSTFS_RPC_SECRET=<your-rpc-secret>
```

## 兼容性别名

为便于平滑迁移，在未设置标准的 `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` 时，RustFS 兼容以下旧版和 MinIO 命名的凭证变量：

| 接受的别名 | 标准变量 |
| --- | --- |
| `RUSTFS_ROOT_USER`（旧版） | `RUSTFS_ACCESS_KEY` |
| `RUSTFS_ROOT_PASSWORD`（旧版） | `RUSTFS_SECRET_KEY` |
| `MINIO_ROOT_USER` | `RUSTFS_ROOT_USER` → `RUSTFS_ACCESS_KEY` |
| `MINIO_ROOT_PASSWORD` | `RUSTFS_ROOT_PASSWORD` → `RUSTFS_SECRET_KEY` |

`MINIO_` 前缀映射涵盖更广泛的变量白名单（监听地址、控制台地址、审计 Webhook 设置等），并在启动时作为“外部前缀兼容性映射”生效。

:::note

这些别名已弃用。使用别名时，服务器会记录一次如下警告：`Environment variable MINIO_ROOT_USER is deprecated, use RUSTFS_ROOT_USER instead`。新部署请使用带 `RUSTFS_` 前缀的标准名称；两者同时设置时，标准名称始终优先。

:::

## 根凭证之外的访问

日常访问不应使用根凭证对。请通过端口 9001 上的控制台或 IAM 管理 API 创建权限受限的用户、组、策略和服务账户，仅将根凭证保留用于管理操作。详情请参阅管理章节的 IAM 文档。
