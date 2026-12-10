---
title: "Apache Zeppelin"
description: "通过 S3 笔记本仓库将 Apache Zeppelin 笔记本持久化存储至 RustFS。"
---

本指南通过 Zeppelin 的 S3 笔记本存储后端，将交互式数据分析笔记本 [Apache Zeppelin](https://github.com/apache/zeppelin) 接入 **RustFS**。你将启动指向 RustFS 存储桶的 Zeppelin，创建笔记本，并验证笔记本文件已存入 RustFS 且在容器重启后保持不丢。整个流程已在 `apache/zeppelin:0.12.0` 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Browser["Browser"] -->|"notebook edits"| Z["Zeppelin :8080"]
	Z -->|".zpln files"| RustFS["RustFS :9000"]
```

使用 `S3NotebookRepo` 存储类后，每个笔记本都会以 `.zpln` JSON 文件的形式持久化到存储桶的 `user/notebook/` 前缀下。Zeppelin 直接读写存储桶，因此笔记本可在容器重启后保留，还能在多个实例间共享。

## 1. 启动 Zeppelin

创建环境文件，并替换两个凭证占位符：

```ini title=".env"
AWS_ACCESS_KEY_ID=<your-access-key>
AWS_SECRET_ACCESS_KEY=<your-secret-key>
```

在与 RustFS 相同的 Docker 网络中启动 Zeppelin，并带上 S3 存储设置：

```bash
docker run -d --name zeppelin --network oo-rustfs_default \
  -p 8080:8080 \
  -e AWS_ACCESS_KEY_ID \
  -e AWS_SECRET_ACCESS_KEY \
  -e ZEPPELIN_NOTEBOOK_STORAGE=org.apache.zeppelin.notebook.repo.S3NotebookRepo \
  -e ZEPPELIN_NOTEBOOK_S3_BUCKET=my-bucket \
  -e ZEPPELIN_NOTEBOOK_S3_ENDPOINT=http://rustfs:9000 \
  -e ZEPPELIN_NOTEBOOK_S3_PATH_STYLE_ACCESS=true \
  apache/zeppelin:0.12.0
```

Zeppelin 会自动将 `ZEPPELIN_*` 环境变量解析为配置属性，无需手动修改 `zeppelin-site.xml`。本指南使用已存在的 `my-bucket`；笔记本文件会写入其 `user/notebook/` 前缀下，该前缀由 S3 仓库按需自动创建。

## 2. 创建笔记本

等待 `http://localhost:8080` 的 UI 就绪，在笔记本列表中创建名为 `rustfs-demo` 的笔记本并添加段落，或者使用 REST API：

```bash
NOTE=$(curl -s -X POST "http://localhost:8080/api/notebook" \
  -H "Content-Type: application/json" \
  -d '{"name": "rustfs-demo"}' | python3 -c "import json,sys; print(json.load(sys.stdin)['body'])")
echo "note id: $NOTE"
```

## 3. 在 RustFS 中验证笔记本

列出笔记本前缀：

```bash
rc ls rustfs/my-bucket/user/notebook/ -r
```

笔记本以“笔记本名 + ID”格式命名的 JSON 文件存储：

```text
user/notebook/rustfs-demo_2N4PY7UY5.zpln
```

![RustFS 控制台中存储的 Zeppelin 笔记本](./images/rustfs-zeppelin-notebook.png)

由于 Zeppelin 从存储桶加载笔记本，重启后依然存在：

```bash
docker restart zeppelin
curl -s "http://localhost:8080/api/notebook" | head -c 200
```

重启后笔记本列表中再次出现 `2N4PY7UY5`。

## 4. 停止或重置部署

停止 Zeppelin 并保留笔记本：

```bash
docker rm -f zeppelin
```

笔记本保留在 `my-bucket` 的 `user/notebook/` 前缀下。若要删除它们，请移除该前缀：

```bash
rc rm rustfs/my-bucket/user/notebook/ --recursive --force
```

## 故障排查

### Zeppelin 已启动但存储桶中始终没有笔记本

请确认三个 `ZEPPELIN_NOTEBOOK_S3_*` 环境变量均已正确配置，且凭证变量已成功注入容器——S3 仓库仅在容器启动时初始化，修改配置后必须重建容器。

### `UnknownHostException: my-bucket.rustfs`

路径式寻址开关未生效。请保持 `ZEPPELIN_NOTEBOOK_S3_PATH_STYLE_ACCESS=true` 不变；禁用路径式寻址后，Zeppelin 会尝试采用虚拟主机式寻址，将存储桶名称拼入主机名。

## 后续步骤

- 在使用更多 Zeppelin 功能之前，请先查阅 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Zeppelin 存储文档](https://zeppelin.apache.org/docs/latest/setup/storage/storage.html#notebook-storage-in-s3)按用户划分笔记本存储前缀。
