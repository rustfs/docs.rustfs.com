---
title: "Dify"
description: "将 Dify 的上传文件、知识库文档和系统状态存放在 RustFS 存储桶中。"
---

本指南通过 OpenDAL 存储后端将开源 LLM 应用平台 [Dify](https://github.com/langgenius/dify) 接入 **RustFS**。你将把文件存储后端从本地磁盘切换为 RustFS 存储桶，启动服务，向知识库上传文档，并在存储桶中确认对象已写入。整个流程已在 Dify `1.18.0`（Docker Compose）环境下验证通过。

前置条件：已安装 Docker Compose。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Console["Console / API"] -->|"files/upload"| RustFS["RustFS :9000"]
	RustFS -->|"upload_files, secrets"| API["api / worker"]
```

Dify 通过所配置的存储后端持久化保存上传文档、知识库文件和引导密钥（`.dify_secret_key`、工作区密钥）。切换为对象存储桶后，这些数据均不再保存在容器本地磁盘上。

## 1. 为 RustFS 配置存储

在 `docker/.env`（从 `.env.example` 复制得到）中将 OpenDAL 切换至 S3 存储协议（scheme）：

```ini title="docker/.env"
STORAGE_TYPE=opendal
OPENDAL_SCHEME=s3
OPENDAL_S3_ENDPOINT=http://<your-rustfs-endpoint>:9000
OPENDAL_S3_BUCKET=dify
OPENDAL_S3_ACCESS_KEY_ID=<your-access-key>
OPENDAL_S3_SECRET_ACCESS_KEY=<your-secret-key>
OPENDAL_S3_REGION=us-east-1
OPENDAL_S3_ENABLE_PATH_STYLE=true
OPENDAL_S3_ROOT=/
```

启动服务前先创建存储桶：

```bash
aws s3 mb s3://dify --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::note[将 RustFS 接入 Compose 网络]

Compose 服务运行在独立的 bridge 网络中，而 Docker 默认隔离不同的 bridge 网络——`http://172.17.0.2:9000` 这类地址在 `api` 容器内会连接超时。请将 RustFS 容器以别名加入 Compose 网络，并在端点配置中使用该别名：

```bash
docker network connect --alias rustfs <compose-network> <rustfs-container>
```

修改 `.env` 后必须重建容器——`docker compose restart` 不会重新加载环境变量。

:::

## 2. 启动服务并初始化

```bash
cd dify/docker
docker compose up -d
```

待 `api` 服务健康检查通过后，在 Web UI（`http://localhost:80`）创建管理员账号。Dify 会随即把引导状态写入存储桶：

```bash
aws s3 ls s3://dify/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 14:31:00         65 .dify_secret_key
2026-11-01 14:33:06       1674 privkeys/<tenant-id>/private.pem
```

引导密钥与工作区私钥现已全部托管在 RustFS 中，容器内不再保留持久化密钥状态。

## 3. 上传知识库文档

在 Web UI 中创建知识库并上传文档。上传内容会写入存储桶的 `upload_files/<tenant-id>/` 前缀下：

```bash
aws s3 ls s3://dify/upload_files/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 15:25:53        128 upload_files/<tenant-id>/0ae369a1-70ed-40e8-b3d9-0f12d0b7c699.txt
```

上传完成后对象即可在存储桶中查见，后续索引流程会直接基于存储桶中的对象副本执行。

![RustFS 控制台中的 Dify 上传文件](./images/rustfs-dify-uploads.png)

## 4. 停止或重置

保留存储桶中的对象并停止服务：

```bash
docker compose down
```

删除 Dify 数据：

```bash
aws s3 rm s3://dify --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::warning[重置环境时请一并清理 bind mount]

Dify 的 Compose 配置将数据库和本地存储目录通过 bind mount 挂载至 `docker/volumes/`。`docker compose down -v` 不会删除 bind mount 目录——如需彻底重置环境，请手动删除 `docker/volumes/`，否则旧管理员账号和加密状态会被保留。

:::

## 故障排查

### 启动日志访问存储桶时报错 `tcp connect error: Connection timed out`

Dify 服务容器无法访问 RustFS 地址，原因通常是不同 Docker bridge 之间的网络隔离。请按第 1 步将 RustFS 容器以网络别名加入 Compose 网络。

### 登录时报错 `Invalid encrypted data`

管理员密码字段会由前端进行 Base64 编码；直接向 console API 提交明文密码会导致校验失败。请通过 Web UI 完成账号和密码操作，或在调用 API 前按前端规范编码该字段。

### 创建文档时报错 `Default model not found for text-embedding`

`high-quality` 索引模式需要在 Dify 中预先配置向量嵌入（embedding）模型供应商。如果仅测试存储集成，可选择 `economy` 索引模式，或先配置模型供应商。

### 上传文件仍写入本地磁盘

`api` 和 `worker` 容器仍沿用修改 `.env` 之前的旧实例。请执行 `docker compose up -d --force-recreate` 重建服务，确保各容器加载新的存储配置。

## 下一步

- 在扩展大规模知识库之前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Dify 环境变量参考](https://docs.dify.ai/en/self-host/deploy/configuration/environments)，在同一存储桶上进一步配置插件守护进程的独立 S3 参数与分片上传调优。
