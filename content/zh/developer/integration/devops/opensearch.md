---
title: "OpenSearch"
description: "使用 repository-s3 插件将 OpenSearch 索引快照保存到 RustFS。"
---

本指南通过 `repository-s3` 插件，将源自 Elasticsearch 的开源搜索与分析套件 [OpenSearch](https://github.com/opensearch-project/OpenSearch) 连接到 **RustFS**。你将注册一个以 RustFS 存储桶为后端的 S3 快照仓库，对索引创建快照并还原。整个流程使用 `opensearchproject/opensearch:3.8.0` 及内置的 `repository-s3` 插件对 `rustfs/rustfs-x86-musl:v2.3.1` 验证通过。

你需要安装 Docker，或一个可以安装插件并修改配置的 OpenSearch 节点。本部署用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Client["REST client"] --> OS["OpenSearch :9200"]
	OS -->|"snapshot files"| RustFS["RustFS :9000"]
	RustFS -->|"restore"| OS
```

`repository-s3` 插件会将快照写成分片归档与元数据块（blob）存入存储桶。仓库注册属于集群级配置，每个节点都需要安装该插件并配置相同的客户端参数。

## 1. 运行 OpenSearch

禁用安全插件并以较小的堆内存启动单节点：

```bash
docker run -d --name opensearch --network oo-rustfs_default -p 9200:9200 \
  -e discovery.type=single-node \
  -e OPENSEARCH_JAVA_OPTS="-Xms512m -Xmx512m" \
  -e DISABLE_SECURITY_PLUGIN=true \
  opensearchproject/opensearch:3.8.0
```

当 `curl http://localhost:9200` 返回集群信息（需一到两分钟）即表示节点就绪。

## 2. 安装 repository-s3 插件

镜像没有预装 S3 仓库插件。安装后重启节点：

```bash
docker exec opensearch bin/opensearch-plugin install --batch repository-s3
docker restart opensearch
```

## 3. 配置 S3 客户端

凭证属于安全配置项，必须存入 OpenSearch keystore，不能写在仓库请求或 `opensearch.yml` 中。创建 keystore 条目并替换全部连接占位符：

```bash
docker exec opensearch sh -c \
  "printf '<your-access-key>' | bin/opensearch-keystore create 2>/dev/null; \
   printf '<your-access-key>' | bin/opensearch-keystore add -f -x s3.client.default.access_key; \
   printf '<your-secret-key>' | bin/opensearch-keystore add -f -x s3.client.default.secret_key"
```

把非敏感的客户端设置加入 `config/opensearch.yml`：

```yaml title="opensearch.yml"
network.host: 0.0.0.0
plugins.security.disabled: true
s3.client.default.endpoint: http://<your-rustfs-endpoint>:9000
s3.client.default.protocol: http
s3.client.default.path_style_access: "true"
```

再次重启节点，使其读取 keystore 与新配置：

```bash
docker restart opensearch
```

在节点启动期间创建存储桶：

```bash
rc mb rustfs/opensearch-snapshots
```

## 4. 注册仓库并创建快照

创建测试索引和文档，然后注册仓库：

```bash
curl -sX PUT http://localhost:9200/rustfs-demo -H "Content-Type: application/json" \
  -d '{"settings":{"number_of_shards":1}}'

curl -sX PUT http://localhost:9200/rustfs-demo/_doc/1 -H "Content-Type: application/json" \
  -d '{"product":"rustfs","via":"opensearch-snapshot"}'

curl -sX PUT "http://localhost:9200/_snapshot/rustfs-repo" -H "Content-Type: application/json" \
  -d '{"type":"s3","settings":{"bucket":"opensearch-snapshots","region":"us-east-1","server_side_encryption_type":"bucket_default"}}'
```

`server_side_encryption_type: bucket_default` 这一设置非常关键：若未设置，插件会默认请求 SSE-S3，而未配置服务端加密主密钥的自托管 RustFS 会拒绝该请求。

创建快照并等待完成：

```bash
curl -sX PUT "http://localhost:9200/_snapshot/rustfs-repo/snapshot-1?wait_for_completion=true" \
  -H "Content-Type: application/json" -d '{"indices":"rustfs-demo"}'
```

```text
{"snapshot":{"snapshot":"snapshot-1","state":"SUCCESS","indices":["rustfs-demo"],...}}
```

## 5. 验证对象并还原

列出存储桶中的对象：

```bash
rc ls rustfs/opensearch-snapshots/ -r
```

```text
index-0
index.latest
indices/5x1bwsWaSv2XINIbeoe-RQ/0/__GgxvoCw-TKuMMAYBq5Khag
indices/5x1bwsWaSv2XINIbeoe-RQ/0/snap-kRgFBiuyQIyPo3_-CMp7Hw.dat
meta-kRgFBiuyQIyPo3_-CMp7Hw.dat
snap-kRgFBiuyQIyPo3_-CMp7Hw.dat
```

删除索引并从快照还原：

```bash
curl -sX DELETE http://localhost:9200/rustfs-demo
curl -sX POST "http://localhost:9200/_snapshot/rustfs-repo/snapshot-1/_restore?wait_for_completion=true"
curl -s http://localhost:9200/rustfs-demo/_doc/1
```

```text
{"_index":"rustfs-demo","_id":"1","found":true,"_source":{"product":"rustfs","via":"opensearch-snapshot"}}
```

![存储在 RustFS 控制台中的 OpenSearch 快照](./images/rustfs-opensearch-snapshot.png)

## 6. 停止或重置

仅移除演示容器、保留存储桶内对象：

```bash
docker rm -f opensearch
```

删除已存储的快照：

```bash
rc rm rustfs/opensearch-snapshots/ --recursive --force
```

## 故障排查

### `Setting [access_key] is insecure, but property [allow_insecure_settings] is not set`

仓库请求中的内联凭证会被拒绝。请按第 3 步将凭证存入 keystore——在 OpenSearch 中，`access_key` 与 `secret_key` 属于安全配置项。

### `SSE-S3 requires RUSTFS_SSE_S3_MASTER_KEY ... (Status Code: 400)`

插件默认使用 SSE-S3 加密上传内容。请按第 4 步以 `"server_side_encryption_type": "bucket_default"` 注册仓库，避免发送加密请求头。

### 启动时报 `unknown setting [s3.client.default.access_key]`

这些设置依赖 repository-s3 插件。如果节点在包含这些配置时启动失败，说明该容器中未安装该插件——请重复第 2 步（通过 `docker exec` 安装的插件在容器重建后会丢失）。

### 仓库验证报 `path is not accessible`

节点无法访问存储桶：请检查容器能否连通 `s3.client.default.endpoint`、`path_style_access` 是否为 `"true"`，以及 keystore 凭证是否已加载（凭证仅在启动时读取，添加后需重启节点）。

## 后续步骤

- 在启用更多 OpenSearch 仓库前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 使用[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参阅 [OpenSearch 快照文档](https://docs.opensearch.org/docs/latest/tuning-your-cluster/availability-and-recovery/snapshots/index/)，了解如何通过 Snapshot Management（SM）策略自动执行快照。
