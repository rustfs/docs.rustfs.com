---
title: "Feast"
description: "将 Feast 的特征注册表和离线 Parquet 数据源存放在 RustFS 存储桶中。"
---

本指南将开源特征存储 [Feast](https://github.com/feast-dev/feast) 接入 **RustFS**，使其同时承担两项存储职责：特征注册表（`registry.db`）保存在存储桶中，离线特征源则读取同一存储桶内的 Parquet 文件。你将应用特征仓库配置、将特征从 RustFS 物化至在线存储，并读回验证。整个流程已在 Feast `0.67.0` 环境中验证通过。

前置条件：Python 3.10+。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Apply["feast apply"] -->|"registry.db"| RustFS["RustFS :9000"]
	RustFS -->|"parquet offline read"| Materialize["feast materialize"]
	Materialize -->|"features"| Online["SQLite online store"]
	Query["get_online_features"] --> Online
```

注册表后端通过 boto3 读写存储桶中的 `registry.db`，文件离线存储则通过 s3fs 读取 Parquet 数据——两者均支持自定义 S3 API 端点，从而让整个特征历史层托管在存储桶中，而在线存储保留在本地。

## 1. 安装带 S3 支持的 Feast

基础包默认不含 S3 客户端依赖，需要显式安装：

```bash
python3 -m venv .venv
./.venv/bin/pip install feast boto3 s3fs
```

上传离线特征数据（请替换所有连接占位符）：

```bash
aws s3 cp driver_stats.parquet s3://my-bucket/feast/driver_stats.parquet \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 2. 配置特征仓库

创建仓库配置文件。注册表采用标准 `s3://` URI，并通过 `FEAST_S3_ENDPOINT_URL` 环境变量覆盖端点；离线数据源则通过 `s3_endpoint_override` 指定端点：

```yaml title="feature_store.yaml"
project: rustfs_demo
provider: local
registry: s3://my-bucket/feast/registry.db
offline_store:
  type: file
entity_key_serialization_version: 3
```

```python title="features.py"
from datetime import timedelta
from feast import Entity, FeatureView, Field, FileSource
from feast.types import Float32, Int64

driver = Entity(name="driver", join_keys=["driver_id"])
source = FileSource(
    name="driver_stats_source",
    path="s3://my-bucket/feast/driver_stats.parquet",
    timestamp_field="event_timestamp",
    s3_endpoint_override="http://<your-rustfs-endpoint>:9000",
)
driver_stats = FeatureView(
    name="driver_stats",
    entities=[driver],
    ttl=timedelta(days=1),
    schema=[Field(name="conv_rate", dtype=Float32), Field(name="avg_daily_trips", dtype=Int64)],
    source=source,
)
```

为注册表客户端导出 S3 API 端点和访问凭证：

```bash
export FEAST_S3_ENDPOINT_URL=http://<your-rustfs-endpoint>:9000
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
```

## 3. 应用仓库配置并物化特征

`feast apply` 会将 `registry.db` 写入存储桶；`materialize-incremental` 则从 RustFS 读取 Parquet 特征并物化至本地在线存储：

```bash
./.venv/bin/feast apply
./.venv/bin/feast materialize-incremental 2026-11-02T00:00:00Z
```

```text
Created entity driver
Created feature view driver_stats
...
driver_stats from 2026-10-31 ... to 2026-11-02 00:00:00+00:00:
```

确认注册表对象已写入 RustFS：

```bash
aws s3 ls s3://my-bucket/feast/ \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:57:58       1322 registry.db
2026-11-01 13:56:43       3680 driver_stats.parquet
```

![RustFS 控制台中的 Feast 注册表与特征数据](./images/rustfs-feast-registry.png)

## 4. 读回特征

```bash
./.venv/bin/python - <<'PY'
from feast import FeatureStore
store = FeatureStore(repo_path=".")
res = store.get_online_features(
    features=["driver_stats:conv_rate", "driver_stats:avg_daily_trips"],
    entity_rows=[{"driver_id": 101}],
).to_dict()
print("conv_rate:", res["conv_rate"][0])
print("avg_daily_trips:", res["avg_daily_trips"][0])
PY
```

```text
conv_rate: 0.699999988079071
avg_daily_trips: 130
```

在线查询返回的特征数据正是由存放在 RustFS 中的 Parquet 文件物化生成的。

## 5. 停止或重置

删除特征仓库对应的存储桶对象：

```bash
aws s3 rm s3://my-bucket/feast --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `Could not import module 'feast.infra.registry.s3'`

S3 注册表存储依赖 `boto3`，但 Feast 基础包默认不会安装它。按第 1 步执行 `pip install boto3` 即可解决（离线存储还需安装 `s3fs`）。

### 物化时报错 `Install s3fs to access S3`

文件离线存储依赖 `s3fs` 读取 Parquet 数据。请按第 1 步将其与 `boto3` 一并安装。

### 注册表 S3 存储忽略自定义端点

注册表后端仅从 `FEAST_S3_ENDPOINT_URL` 环境变量读取端点，常规的 `AWS_ENDPOINT_URL` 对其不生效；`FileSource` 则单独使用自身的 `s3_endpoint_override` 参数。两处均需配置。

### 出现实体键序列化弃用警告

请在 `feature_store.yaml` 中设置 `entity_key_serialization_version: 3`——新建的在线存储已不再接受低于 3 的版本。

## 下一步

- 在将生产注册表指向存储桶之前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Feast 文档](https://docs.feast.dev/)，在同一存储桶上进一步使用流式特征源、特征服务与其他注册表方案。
