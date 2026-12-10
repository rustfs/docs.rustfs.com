---
title: "Restic"
description: "使用 Restic 将本地数据备份到 RustFS，并从兼容 S3 的仓库中恢复快照。"
---

Restic 是一款命令行备份工具，可将快照保存至远端仓库。本页演示如何将 Restic 指向 RustFS、备份本地目录、恢复快照，并验证写入 RustFS 的对象。

前置条件：一台正在运行的 RustFS 实例、一个存储桶（如 `my-bucket`）、已安装的 Restic、对应的存储桶访问密钥，以及 Restic 仓库密码。

:::note[路径式寻址]

Restic 的 S3 后端在对接 RustFS 时应采用路径式寻址。本页将配置 `-o s3.bucket-lookup=path`，并在仓库 URL 中指定存储桶名称。

:::

## 架构

```mermaid
flowchart LR
	Files["Local files"] --> Restic["Restic"]
	Restic -->|S3 API| RustFS["RustFS"]
	RustFS --> Bucket["my-bucket/restic"]
```

Restic 通过 S3 API 将仓库元数据和备份快照写入 RustFS。本页中的仓库前缀是 `restic`，存储桶是 `my-bucket`。

## 1. 准备存储桶

打开 RustFS 控制台（`http://localhost:9001`），创建 `my-bucket`，或选择一个专门用于备份的已有存储桶。

![RustFS 控制台存储桶列表中已选中的备份存储桶 `my-bucket`](./images/restic-console.png)

建议为每个备份作业分配独立的存储桶。截图展示的是英文界面和浅色主题。

## 2. 初始化 Restic 仓库

配置访问凭证、区域、仓库密码及仓库地址：

```bash
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
export RESTIC_PASSWORD=<your-restic-password>
export RESTIC_REPOSITORY=s3:http://localhost:9000/my-bucket/restic
```

使用路径式寻址运行 `restic init` 初始化仓库：

```bash
restic -o s3.bucket-lookup=path init
```

仓库密码用于加密保护快照数据，请与 RustFS 访问密钥分开妥善保管。

## 3. 备份数据

创建一个小型测试目录并执行备份：

```bash
mkdir -p ~/Documents/restic-demo
printf 'hello from RustFS\n' > ~/Documents/restic-demo/hello.txt
restic -o s3.bucket-lookup=path backup ~/Documents/restic-demo
```

备份完成后，Restic 会输出一个快照 ID。修改文件后再次运行命令，可以创建第二个快照。

## 4. 恢复快照

将最新快照恢复至独立目录：

```bash
mkdir -p ~/Documents/restic-restore
restic -o s3.bucket-lookup=path restore latest --target ~/Documents/restic-restore
```

如需恢复历史版本，也可显式指定对应的快照 ID。

## 5. 在 RustFS 中验证仓库

打开 RustFS 控制台进入 `my-bucket`，确认 Restic 已在 `restic/` 前缀下生成仓库对象。

你也可以运行仓库完整性校验：

```bash
restic -o s3.bucket-lookup=path check
```

## 下一步

- [CLI 客户端（rc）](/operations/rc)：用于从命令行创建存储桶和检查对象。
- 若需在非受信任网络中对外暴露 RustFS，请参阅 [TLS 配置](/integration/tls-configured)。