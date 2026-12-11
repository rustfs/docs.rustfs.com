---
title: "RAGFlow"
description: "将 RAGFlow 的上传文档与工作区状态存放在 RustFS 存储桶中。"
---

本指南将开源 RAG 引擎 [RAGFlow](https://github.com/infiniflow/ragflow) 接入 **RustFS** 作为其对象存储后端。RAGFlow 通过兼容 MinIO 的客户端配置，将每份上传文档和解析产物写入兼容 S3 的对象存储。你将把该配置指向 RustFS，启动服务，向知识库上传文档，并在存储桶中确认对象已写入。整个流程已在 `infiniflow/ragflow:v1.0.0-rc3`（Infinity 文档引擎）环境下验证通过。

前置条件：已安装 Docker Compose。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Upload["Knowledge base upload"] --> API["RAGFlow API :9380"]
	API -->|"documents"| RustFS["RustFS :9000"]
	API --> Doc["Infinity / Elasticsearch"]
```

每个租户会分配一个以其租户 ID 命名的存储桶，每份上传文档对应存储桶内的一个对象。解析过程会在源文档同一存储桶下写入额外的解析产物。

## 1. 配置服务指向 RustFS

克隆 RAGFlow 仓库并编辑 `docker/.env`，选择 Infinity 文档引擎并将对象存储客户端指向 RustFS：

```ini title="docker/.env"
DOC_ENGINE=infinity
MINIO_HOST=<your-rustfs-endpoint>
MINIO_USER=<your-access-key>
MINIO_PASSWORD=<your-secret-key>
```

`docker/service_conf.yaml.template` 中的 `minio:` 配置段由这些环境变量渲染而成，因此同一组参数适用于任意兼容 S3 的端点。RAGFlow 会在首次上传时自动为每个租户创建存储桶，无需预先创建。

:::note[为 RustFS 容器配置网络别名]

Compose 服务运行在独立的 bridge 网络中，而 Docker 默认隔离不同 bridge 网络，因此 RustFS 容器的 `172.17.0.x` 地址在服务容器内不可达。请将 RustFS 容器以网络别名加入 Compose 网络，并在 `MINIO_HOST` 中填写该别名：

```bash
docker network connect --alias rustfs ragflow_ragflow <rustfs-container>
```

如果你的镜像仓库无法拉取内置 MinIO 镜像（来自 quay.io），可按需替换——当 `MINIO_HOST` 指向外部端点时，RAGFlow 不会访问内置 MinIO。

:::

## 2. 启动服务

```bash
cd ragflow/docker
docker compose -p ragflow up -d
```

待 API 服务启动就绪后，确认实际加载的存储配置：

```bash
docker logs ragflow-cpu 2>&1 | grep "minio:"
```

```text
minio: {'user': '...', 'password': '...', 'host': 'rustfs:9000', 'bucket': '', 'prefix_path': ''}
```

`bucket` 为空属于正常行为：RAGFlow 会在首次上传时自动为每个租户创建存储桶。

## 3. 向知识库上传文档

先创建用户与 API Key（可通过 `https://localhost:443` 的 Web UI 或用户 API 完成），随后调用 HTTP API 创建知识库并上传文档：

```bash
curl -s -X POST http://localhost:9380/api/v1/datasets \
  -H "Authorization: Bearer <your-api-key>" -H "Content-Type: application/json" \
  -d '{"name":"rustfs-kb"}'

curl -s -X POST "http://localhost:9380/api/v1/datasets/<dataset-id>/documents" \
  -H "Authorization: Bearer <your-api-key>" \
  -F "file=@rustfs-overview.txt"
```

```json
{"code":0,"data":[{"chunk_method":"naive","location":"rustfs-overview.txt","name":"rustfs-overview.txt","run":"UNSTART"}]}
```

确认对象已写入 RustFS（租户存储桶以租户 ID 命名）：

```bash
aws s3 ls s3://<tenant-id>/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 16:02:41        204 rg-doc.txt
```

读回对象并与本地上传文件进行比对：

```bash
aws s3 cp s3://<tenant-id>/rg-doc.txt - \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

![RustFS 控制台中的 RAGFlow 上传文档](./images/rustfs-ragflow-docs.png)

## 4. 解析与检索

文档解析（向 `PUT /api/v1/datasets/{id}/documents/{doc_id}` 发送 `{"run":"parse"}`）会从 RustFS 读取已存储的源对象，并将分块产物写入同级位置。解析还需在 RAGFlow 中配置向量嵌入（embedding）模型——该步骤取决于你的模型环境，与存储层无关。

## 5. 停止或重置

保留存储桶中的对象并停止服务：

```bash
docker compose -p ragflow stop
```

删除租户数据：

```bash
aws s3 rm s3://<tenant-id> --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### 上传成功但 RustFS 中没有对象

服务仍在连接内置 MinIO。请检查启动日志中的 `minio:` 行——如果 host 不是你的 RustFS 网络别名，说明 `.env` 的修改尚未生效，请运行 `docker compose -p ragflow up -d --force-recreate ragflow-cpu` 重建容器。

### 启动日志报错 `tcp connect error: Connection timed out`

RustFS 容器地址在 Compose 网络中不可达。请按第 1 步将 RustFS 容器以网络别名加入 Compose 网络，并将 `MINIO_HOST` 设为该别名。

### `/api/v1` 报错 `Authentication error: API key is invalid!`

`/api/v1` SDK 路由要求使用 RAGFlow API Key（在 Web UI 中生成），而非登录会话的 access token；`/v1/*` 路由才使用登录会话。

### 注册或登录时报错密码无效

RAGFlow 要求客户端在发送密码前先使用其内置 RSA 公钥加密，Web UI 会自动完成这一步骤。除非你在客户端复现该加密逻辑，否则请直接通过 Web UI 创建账号。

## 下一步

- 在大规模导入文档前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [RAGFlow 文档](https://ragflow.io/docs/dev/)，在同一存储桶之上进一步配置分块模板、向量嵌入模型与 Agent 工作流。
