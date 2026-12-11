---
title: "Weaviate"
description: "使用 backup-s3 模块将 Weaviate 集合备份至 RustFS 存储桶。"
---

本指南通过 `backup-s3` 模块将面向 AI 搜索与 RAG 的开源向量数据库 [Weaviate](https://github.com/weaviate/weaviate) 接入 **RustFS**。你将启用该模块，创建集合并写入向量数据，在存储桶中生成备份，再完成恢复验证。整个流程已在 `semitechnologies/weaviate:1.31.0` 环境下向 RustFS 存储桶备份验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Weaviate["Weaviate :8080"] -->|"backup create"| RustFS["RustFS :9000"]
	RustFS -->|"backup restore"| Weaviate
```

备份操作会将 `backup_config.json`、每个集合的 `backup.json` 与数据分块写入存储桶的 `<backup-id>/` 前缀下，恢复时则按原集合名称读回。

## 1. 启用 backup-s3 模块

启用备份模块及 S3 配置启动 Weaviate。访问凭证使用标准 AWS 环境变量——Weaviate 1.31 的备份模块读取 `AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY`，而不读取 `BACKUP_S3_ACCESS_KEY_ID`：

```bash
docker run -d --name weaviate -p 8080:8080 \
  -e QUERY_DEFAULTS_LIMIT=20 \
  -e AUTHENTICATION_ANONYMOUS_ACCESS_ENABLED=true \
  -e PERSISTENCE_DATA_PATH=/var/lib/weaviate \
  -e ENABLE_MODULES=backup-s3 \
  -e BACKUP_S3_BUCKET=my-bucket \
  -e AWS_REGION=us-east-1 \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -e BACKUP_S3_ENDPOINT=<your-rustfs-endpoint>:9000 \
  -e BACKUP_S3_USE_SSL=false \
  -e CLUSTER_HOSTNAME=weaviate-demo \
  semitechnologies/weaviate:1.31.0
```

:::note[端点格式与凭证]

`BACKUP_S3_ENDPOINT` 仅接受不含协议前缀的主机和端口——该模块底层的 AWS SDK Go v1 遇到 `http://...` 格式会报错 `Endpoint url cannot have fully qualified paths`。TLS 由 `BACKUP_S3_USE_SSL=false` 控制，请求默认采用路径式寻址。如果误配了 `BACKUP_S3_ACCESS_KEY_ID` 而未配置 `AWS_ACCESS_KEY_ID`，客户端将以匿名方式访问，导致每次备份均报 `Access Denied`。

:::

确认模块已加载：

```bash
curl -s http://localhost:8080/v1/meta | grep -o "backup-s3"
```

## 2. 创建集合并备份

Weaviate 1.31 用 `POST /v1/schema` 建集合。插入两个对象后发起备份：

```bash
curl -s -X POST http://localhost:8080/v1/schema \
  -H "Content-Type: application/json" \
  -d '{"class":"Doc","vectorizer":"none","properties":[{"name":"title","dataType":["text"]}]}'

curl -s -X POST http://localhost:8080/v1/objects -H "Content-Type: application/json" \
  -d '{"class":"Doc","properties":{"title":"RustFS vector backup"},"vector":[0.11,0.22,0.33,0.44]}'

curl -s -X POST http://localhost:8080/v1/objects -H "Content-Type: application/json" \
  -d '{"class":"Doc","properties":{"title":"Weaviate on object storage"},"vector":[0.11,0.22,0.33,0.44]}'

curl -s -X POST http://localhost:8080/v1/backups/s3 -H "Content-Type: application/json" \
  -d '{"id":"rustfs-demo"}'
```

```json
{"backend":"s3","classes":["Doc"],"id":"rustfs-demo","path":"s3://my-bucket/rustfs-demo","status":"STARTED"}
```

待备份状态变为 `SUCCESS` 后，确认对象已写入 RustFS（请替换所有连接占位符）：

```bash
curl -s http://localhost:8080/v1/backups/s3/rustfs-demo
aws s3 ls s3://my-bucket/rustfs-demo/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:46:10        304 rustfs-demo/backup_config.json
2026-11-01 13:46:08       1406 rustfs-demo/weaviate-demo/Doc/chunk-1
2026-11-01 13:46:08      27666 rustfs-demo/weaviate-demo/backup.json
```

![RustFS 控制台中的 Weaviate 备份对象](./images/rustfs-weaviate-backup.png)

## 3. 恢复

将备份恢复至 Weaviate（如需执行全新恢复，请先删除当前在线集合）：

```bash
curl -s -X POST http://localhost:8080/v1/backups/s3/rustfs-demo/restore \
  -H "Content-Type: application/json" -d '{}'
```

查询恢复后的数据：

```bash
curl -s -X POST http://localhost:8080/v1/graphql -H "Content-Type: application/json" \
  -d '{"query":"{Get{Doc(limit:2){title}}}"}'
```

```json
{"data":{"Get":{"Doc":[{"title":"RustFS vector backup"},{"title":"Weaviate on object storage"}]}}}
```

## 4. 停止或重置

保留存储桶中的对象并清理演示容器：

```bash
docker rm -f weaviate
```

删除已存储的备份：

```bash
aws s3 rm s3://my-bucket/rustfs-demo --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### 启动时报错 `Endpoint url cannot have fully qualified paths`

`BACKUP_S3_ENDPOINT` 中包含了协议前缀。请改为纯 `host:port` 格式，并设置 `BACKUP_S3_USE_SSL=false`。

### 创建备份时报错 `Access Denied`

备份模块未读取到有效凭证。Weaviate 1.31 的 S3 客户端从环境变量读取 `AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY`（或 `AWS_ACCESS_KEY`/`AWS_SECRET_KEY`），仅配置 `BACKUP_S3_ACCESS_KEY_ID` 不生效。

### 报错信息中出现 `s3://my-bucket/s3Path/...`

在该版本中，`BACKUP_S3_PATH` 表示存储桶内的子前缀，而非路径式寻址开关——切勿将其设为 `s3Path`。Weaviate 的 S3 客户端对接自定义端点时会自动采用路径式寻址。

### `check if backup ... exists` 报意外错误

Weaviate 容器无法连通 RustFS。请确认端点主机名可解析且目标存储桶已创建。

## 下一步

- 在配置自动化备份计划前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Weaviate 备份文档](https://docs.weaviate.io/deploy/configuration/backups)，在同一存储桶上使用恢复过滤、基于角色的备份及文件系统备选后端。
