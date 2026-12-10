---
title: "Kopia"
description: "使用 Kopia 的 S3 仓库后端将数据备份至 RustFS。"
---

本指南将开源备份恢复工具 [Kopia](https://github.com/kopia/kopia) 的 S3 仓库后端接入 **RustFS**。你将在 RustFS 存储桶中初始化仓库，对本地目录创建快照，将其恢复至空目录，并逐一比对文件校验和。整个流程已在 `kopia/kopia:0.18.1` 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Source["Source files"] -->|snapshot| Kopia["Kopia"]
	Kopia -->|"encrypted blocks"| RustFS["RustFS :9000"]
	Kopia -->|restore| Restore["Restored files"]
```

Kopia 会将仓库元数据文件以及经过去重和加密的内容块写入存储桶。恢复时，Kopia 读回对应内容块并重组原始文件，因此每个恢复文件的校验和都必须与源文件完全一致。

## 1. 创建仓库

先创建存储桶，再在其中初始化 Kopia 仓库。端点参数需填写纯 `host:port`（不含协议前缀）；`--disable-tls` 表示使用明文 HTTP 连接：

```bash
rc alias set rustfs http://<your-rustfs-endpoint>:9000 <your-access-key> <your-secret-key>
rc mb rustfs/kopia-backups

docker run --rm --network oo-rustfs_default kopia/kopia:0.18.1 repository create s3 \
  --bucket kopia-backups \
  --access-key <your-access-key> \
  --secret-access-key <your-secret-key> \
  --endpoint <your-rustfs-endpoint>:9000 \
  --region us-east-1 \
  --disable-tls \
  --password <your-kopia-password> \
  --override-username demo --override-hostname workstation
```

Kopia 在返回成功之前，会通过 S3 API 执行一次读写探测以校验对象存储后端。

## 2. 连接仓库、创建快照并恢复

在存放 `repository.config`（由上一步生成）的目录中执行以下命令。Kopia 会从该文件读取连接配置，因此 S3 参数只需提供一次：

```bash
export KOPIA_PASSWORD=<your-kopia-password>
export KOPIA_CONFIG_PATH=/config/repository.config

alias kopia='docker run --rm --network oo-rustfs_default \
  -e KOPIA_PASSWORD -e KOPIA_CONFIG_PATH \
  -v "$PWD/config:/config" \
  -v "$PWD/source:/source:ro" \
  -v "$PWD/restore:/restore" kopia/kopia:0.18.1'

kopia repository connect s3 \
  --bucket kopia-backups \
  --access-key <your-access-key> \
  --secret-access-key <your-secret-key> \
  --endpoint <your-rustfs-endpoint>:9000 \
  --region us-east-1 --disable-tls \
  --override-username demo --override-hostname workstation

kopia snapshot create /source
kopia snapshot list
```

将快照恢复至空目录，并与源文件比对校验和。快照 ID 为 `snapshot list` 输出的 `ka...` 标识：

```bash
kopia restore <snapshot-id> /restore

sha256sum source/blob.bin restore/blob.bin
```

```text
bec4530e2798465b...  source/blob.bin
bec4530e2798465b...  restore/blob.bin
```

## 3. 在 RustFS 中验证对象

列出存储桶：

```bash
rc ls rustfs/kopia-backups/ -r
```

输出包含仓库格式文件以及快照写入的打包内容块：

```text
kopia.blobcfg
kopia.repository
p0000.../...
```

![RustFS 控制台中存储的 Kopia 仓库块](./images/rustfs-kopia-repo.png)

## 4. 停止或重置

Kopia 是客户端工具，自身不保存运行状态。删除仓库和全部快照：

```bash
rc rb rustfs/kopia-backups --force
```

## 故障排查

### `Endpoint url cannot have fully qualified paths`

端点参数必须是纯 `host:port` 形式，不能包含协议前缀或路径——Kopia 会自行拼接对象 URL。

### `server gave HTTP response to HTTPS client`

未指定 `--disable-tls` 时，Kopia 默认使用 HTTPS。对接未启用 TLS 的 RustFS 时，必须在 `repository create s3` 和 `repository connect s3` 命令中都添加 `--disable-tls`。

### `can't connect to storage` 并伴随 DNS 错误

S3 客户端正在尝试使用虚拟主机式寻址。请保持端点为纯 `host:port` 形式，Kopia 对该格式端点默认采用路径式寻址。

## 后续步骤

- 在使用更多 Kopia 操作之前，请先查阅 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Kopia 仓库文档](https://kopia.io/docs/repositories/)配置备份策略、保留周期与定时快照。
