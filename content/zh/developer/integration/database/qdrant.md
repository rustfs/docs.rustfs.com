---
title: "Qdrant"
description: "通过 S3 快照存储将 Qdrant 集合快照存放至 RustFS 存储桶。"
---

本指南将面向 AI 搜索与 RAG 的开源向量数据库 [Qdrant](https://github.com/qdrant/qdrant) 接入 **RustFS** 作为其快照存储后端。你将启用 S3 快照存储，创建集合并插入向量，将快照上传至存储桶，随后在全新节点上完成恢复。整个流程已在 `qdrant/qdrant:v1.20.0` 上采用路径式寻址写入 RustFS 存储桶验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	API["Qdrant REST :6333"] -->|"snapshot"| S3["RustFS :9000"]
	S3 -->|"recover"| Fresh["Fresh Qdrant node"]
```

启用 `snapshots_storage: s3` 后，每个集合快照都会上传至存储桶的 `<prefix>/snapshots/<collection>/` 前缀下，指向同一存储桶的新节点无需依赖本地文件即可重建任意集合。

## 1. 配置 Qdrant 指向 RustFS

通过环境变量配置快照存储——`QDRANT__` 前缀对应层级配置项，`S3_CONFIG__ENDPOINT_URL` 用于指定兼容 S3 的自定义端点。存储桶需提前创建，前缀可留空。

```bash
docker run -d --name qdrant -p 6333:6333 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__SNAPSHOTS_STORAGE=s3 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__BUCKET=my-bucket \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__PREFIX=qdrant \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__REGION=us-east-1 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ACCESS_KEY=<your-access-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__SECRET_KEY=<your-secret-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ENDPOINT_URL=http://<your-rustfs-endpoint>:9000 \
  qdrant/qdrant:v1.20.0
```

:::note[注意 QDRANT__STORAGE__SNAPSHOTS_CONFIG 路径]

已发布版本的配置位于 `storage.snapshots_config` 下（而非 `storage.snapshots`），S3 配置段的端点键名为 `endpoint_url`。如果挂载了沿用旧键名的 `custom_config.yaml`，配置会被静默忽略，快照仍会写入本地 `./snapshots` 目录。验证方式：创建一次快照后检查本地目录是否保持为空。

:::

## 2. 创建集合并生成快照

创建集合、插入向量并触发快照：

```bash
curl -s -X PUT http://localhost:6333/collections/demo \
  -H "Content-Type: application/json" \
  -d '{"vectors":{"size":4,"distance":"Dot"}}'

curl -s -X PUT "http://localhost:6333/collections/demo/points?wait=true" \
  -H "Content-Type: application/json" \
  -d '{"points":[{"id":1,"vector":[0.1,0.2,0.3,0.4],"payload":{"city":"Berlin"}},{"id":2,"vector":[0.9,0.8,0.7,0.6],"payload":{"city":"Tokyo"}}]}'

curl -s -X POST http://localhost:6333/collections/demo/snapshots
```

```json
{"result":{"name":"demo-8437507706552082-2026-11-01-13-31-15-0.snapshot","size":64512},"status":"ok"}
```

确认快照对象已写入 RustFS（请替换所有连接占位符）：

```bash
aws s3 ls s3://my-bucket/qdrant/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:31:15  64512 qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot
```

![RustFS 控制台中的 Qdrant 快照对象](./images/rustfs-qdrant-snapshots.png)

## 3. 在全新节点上恢复

快照将恢复至同名集合。清空本地节点（或启动全新节点）并指向同一存储桶，从 RustFS 下载快照后通过恢复 API 上传：

```bash
aws s3 cp "s3://my-bucket/qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot" . \
  --endpoint-url http://<your-rustfs-endpoint>:9000

curl -s -X POST "http://localhost:6333/collections/demo/snapshots/upload?priority=snapshot" \
  -F "snapshot=@demo-8437507706552082-2026-11-01-13-31-15-0.snapshot"
```

验证恢复的数据：

```bash
curl -s -X POST http://localhost:6333/collections/demo/points/scroll \
  -H "Content-Type: application/json" -d '{"limit":2,"with_payload":true}'
```

```json
{"result":{"points":[{"id":1,"payload":{"city":"Berlin"}},{"id":2,"payload":{"city":"Tokyo"}}]},"status":"ok"}
```

所有向量数据与 payload 均已从 RustFS 中存储的快照完整恢复。

## 4. 停止或重置

保留存储桶中的对象并清理演示容器：

```bash
docker rm -f qdrant
```

删除已存储的快照：

```bash
aws s3 rm s3://my-bucket/qdrant --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### 快照仍出现在容器的 `/qdrant/snapshots` 下

存储切换未生效——通常是环境变量路径拼写有误，或被旧配置文件覆盖。请严格按第 1 步设置 `QDRANT__STORAGE__SNAPSHOTS_CONFIG__*` 环境变量并重启容器，随后确认本地快照目录保持为空。

### `Wrong input: Snapshot is not compatible with existing collection`

目标集合已存在且结构定义不一致。恢复前请先删除已有集合——上传恢复 API 会按快照定义自动重建集合。

### 生成快照后存储桶中没有对象

存储桶名称或端点配置有误。端点必须包含协议前缀且存储桶必须已存在；快照对象键格式为 `<prefix>/snapshots/<collection>/<name>.snapshot`，请使用递归列举查看。

## 下一步

- 在规划定时快照备份前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Qdrant 快照文档](https://qdrant.tech/documentation/snapshots/)，在同一存储桶上使用全量存储快照、分片级快照及版本兼容性管理。
