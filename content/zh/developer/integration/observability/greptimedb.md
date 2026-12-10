---
title: "GreptimeDB"
description: "以 RustFS 作为 GreptimeDB 的兼容 S3 对象存储后端。"
---

本指南将云原生开源时序数据库 [GreptimeDB](https://github.com/GreptimeTeam/greptimedb) 连接到 **RustFS** 作为对象存储后端。你将启动一个 `[storage]` 配置指向 RustFS 存储桶的 standalone 实例，通过 SQL API 写入时序数据，并确认存储桶中的 Parquet 文件与 manifest。整个流程使用 `greptime/greptimedb`（main，commit `179ff8e5`）对 `rustfs/rustfs-x86-musl:v2.3.1` 验证通过。

你需要安装 Docker，或准备好本地 GreptimeDB 二进制文件。本部署用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	SQL["SQL / Prometheus API"] --> DB["GreptimeDB"]
	DB -->|"SST + manifests"| RustFS["RustFS :9000"]
```

GreptimeDB 将 WAL 和最新数据保留在本地，随后将 SSTable（Parquet）与表 manifest 持久化到对象存储。将存储后端指向 RustFS 后，该存储桶即成为所有表数据的持久化存储位置。

## 1. 配置存储后端

创建存储桶以及包含 S3 存储配置的配置文件，并替换全部连接占位符：

```toml title="greptimedb.toml"
[storage]
type = "S3"
bucket = "<your-bucket>"
root = "greptimedb"
access_key_id = "<your-access-key>"
secret_access_key = "<your-secret-key>"
endpoint = "http://<your-rustfs-endpoint>:9000"
region = "us-east-1"
```

GreptimeDB 对自定义端点默认采用路径式寻址；虚拟主机式寻址需要显式开启 `enable_virtual_host_style`，因此对接 RustFS 无需额外参数。

## 2. 运行 GreptimeDB

以配置文件启动 standalone 实例：

```bash
docker run -d --name greptimedb --network oo-rustfs_default -p 4000:4000 -p 4002:4002 \
  -v "$PWD/greptimedb.toml":/etc/greptimedb/greptimedb.toml:ro \
  greptime/greptimedb:latest standalone start \
  --http-addr 0.0.0.0:4000 \
  --mysql-addr 0.0.0.0:4002 \
  --config-file /etc/greptimedb/greptimedb.toml
```

`4000` 端口提供 HTTP SQL 端点，`4002` 提供 MySQL 协议。

## 3. 写入并查询时序数据

创建表、插入数据并查询验证。HTTP SQL 端点接受表单编码请求：

```bash
curl -s -X POST "http://localhost:4000/v1/sql" \
  --data-urlencode "sql=CREATE TABLE rustfs_demo (host STRING, cpu DOUBLE, mem DOUBLE, ts TIMESTAMP TIME INDEX)"

curl -s -X POST "http://localhost:4000/v1/sql" \
  --data-urlencode "sql=INSERT INTO rustfs_demo VALUES (\"node-1\", 0.31, 0.62, 1790681000000), (\"node-1\", 0.35, 0.63, 1790681060000), (\"node-2\", 0.51, 0.71, 1790681000000)"
```

```text
{"output":[{"affectedrows":3}],"execution_time_ms":2}
```

查询回读：

```bash
curl -s -X POST "http://localhost:4000/v1/sql" \
  --data-urlencode "sql=SELECT * FROM rustfs_demo ORDER BY ts"
```

```text
{"output":[{"records":{"rows":[["node-2",0.51,0.71,1790681000000],["node-1",0.35,0.63,1790681060000]],"total_rows":2}}]}
```

## 4. 验证 RustFS 中的对象

列出存储桶内容——memtable 刷盘后，存储桶中会出现 Parquet SSTable 和 JSON manifest：

```bash
rc ls rustfs/<your-bucket>/ -r
```

```text
greptimedb/data/greptime/public/1024/1024_0000000000/manifest/00000000000000000000.json
greptimedb/data/greptime/greptime_private/1025/1025_0000000000/b11e8b25-5763-4f05-bcab-b6ee0a756a69.parquet
greptimedb/data/greptime/greptime_private/1025/1025_0000000000/manifest/00000000000000000001.json
```

每个数据库在 `data/` 下有自己的目录，按 region 存放的 `manifest/*.json` 描述了查询时读回的 SSTable。

![存储在 RustFS 控制台中的 GreptimeDB 数据](./images/rustfs-greptimedb-data.png)

## 5. 停止或重置

仅移除演示容器、保留存储桶内对象：

```bash
docker rm -f greptimedb
```

删除已存储的数据：

```bash
rc rm rustfs/<your-bucket>/ --recursive --force
```

## 故障排查

### `Form requests must have Content-Type: application/x-www-form-urlencoded`

`/v1/sql` HTTP 端点只接受表单编码请求体。请用 `curl --data-urlencode "sql=..."`（或 `application/x-www-form-urlencoded`）传 SQL，不要用 JSON 请求体。

### 存储桶一直为空

GreptimeDB 会异步将 memtable 刷写到对象存储。多写入几条记录并等待数秒（或手动触发 flush），再列出存储桶内容。

### 启动时报 S3 错误

确认 `endpoint` 包含协议前缀、存储桶已创建，且 `access_key_id`/`secret_access_key` 与 RustFS 访问密钥及秘密密钥匹配。`root` 为可选项，但建议保留，以便所有表目录均位于已知前缀下。

## 后续步骤

- 在启用更多 GreptimeDB 存储选项前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 使用[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参阅 [GreptimeDB 配置参考](https://docs.greptime.com/operational-guide/configure/configure-datanode/)，针对生产负载调整 flush 周期与缓存层。
