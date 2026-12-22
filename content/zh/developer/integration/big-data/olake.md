---
title: "OLake"
description: "使用 OLake 通过变更数据捕获（CDC）将 PostgreSQL 表复制为存储在 RustFS 中的 Apache Iceberg 表。"
---

本指南将 [OLake](https://olake.io/docs/) 接入 **RustFS**。OLake 是一个开源的 EL（Extract-Load）平台，可将 Apache Iceberg 表或 Parquet 文件写入对象存储。你将先通过一次全量加载把 PostgreSQL 表复制为 Iceberg 表，再通过变更数据捕获（CDC）同步插入、更新和删除操作。Iceberg REST catalog 负责保存表元数据，RustFS 负责存储元数据文件和数据文件。该流程已使用 OLake `v1.3.1`（`olakego/source-postgres`）、`apache/iceberg-rest-fixture:1.10.1` 和 PostgreSQL 17 在 `rustfs/rustfs:1.1.0` 上验证。

你需要安装 Docker 及其 Compose 插件。本部署仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Postgres["PostgreSQL"] -->|"full load and CDC"| OLake["OLake"]
	OLake -->|"REST catalog API"| Catalog["Iceberg REST catalog"]
	OLake -->|"S3 API"| RustFS["RustFS :9000"]
	Catalog -->|"S3FileIO"| RustFS
```


OLake 先读取整张表，然后从 PostgreSQL 逻辑复制槽持续读取变更。它在 REST catalog 中注册 Iceberg 表，并将 Parquet 数据文件和 Iceberg 元数据写入 RustFS 中的 `s3://my-bucket/warehouse`。

## 1. 创建项目文件

创建工作目录：

```bash
mkdir rustfs-olake
cd rustfs-olake
```


创建环境变量文件并替换占位符：

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
POSTGRES_PASSWORD=<your-postgres-password>
```


请勿将 `.env` 提交到源代码仓库。

创建 Compose 文件。它会运行 RustFS、一次性的存储桶初始化服务、Iceberg REST catalog，以及启用了逻辑复制的 PostgreSQL 源库：

```yaml title="compose.yaml"
name: rustfs-olake

services:
  rustfs:
    image: rustfs/rustfs:1.1.0
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
      RUSTFS_VOLUMES: /data
      RUSTFS_ADDRESS: ":9000"
      RUSTFS_CONSOLE_ADDRESS: ":9001"
      RUSTFS_CONSOLE_ENABLE: "true"
    volumes:
      - rustfs-data:/data
    ports:
      - "9000:9000"
      - "9001:9001"

  create-bucket:
    image: rustfs/rc:v0.1.40
    depends_on:
      - rustfs
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
    entrypoint:
      - /bin/sh
      - -c
      - |
        until /usr/bin/rc alias set rustfs http://rustfs:9000 "$${RUSTFS_ACCESS_KEY}" "$${RUSTFS_SECRET_KEY}"; do
          echo "Waiting for RustFS..."
          sleep 2
        done
        /usr/bin/rc ls rustfs/my-bucket >/dev/null 2>&1 || /usr/bin/rc mb rustfs/my-bucket

  rest:
    image: apache/iceberg-rest-fixture:1.10.1
    depends_on:
      create-bucket:
        condition: service_completed_successfully
    environment:
      AWS_ACCESS_KEY_ID: ${RUSTFS_ACCESS_KEY}
      AWS_SECRET_ACCESS_KEY: ${RUSTFS_SECRET_KEY}
      AWS_REGION: us-east-1
      CATALOG_WAREHOUSE: s3://my-bucket/warehouse
      CATALOG_IO__IMPL: org.apache.iceberg.aws.s3.S3FileIO
      CATALOG_S3_ENDPOINT: http://rustfs:9000
      CATALOG_S3_PATH__STYLE__ACCESS: "true"
    ports:
      - "8181:8181"

  postgres:
    image: postgres:17
    command: ["postgres", "-c", "wal_level=logical", "-c", "wal_sender_timeout=0"]
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: shop
    volumes:
      - postgres-data:/var/lib/postgresql/data

volumes:
  rustfs-data:
  postgres-data:
```


启动服务，并确认 `create-bucket` 服务以退出码 `0` 结束：

```bash
docker compose up -d
docker compose ps -a
```


Compose 项目名称会让所有服务加入 `rustfs-olake_default` 网络。后续步骤中 OLake 也加入该网络，因此可以通过 `http://rustfs:9000` 访问 RustFS，通过 `http://rest:8181` 访问 catalog。

## 2. 准备 PostgreSQL 源库

为 OLake 创建复制用户、包含 100 行数据的示例表、发布（publication）和逻辑复制槽：

```sql title="setup.sql"
CREATE USER olake_user WITH REPLICATION PASSWORD '<olake-user-password>';
GRANT USAGE ON SCHEMA public TO olake_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO olake_user;

CREATE TABLE public.orders (
  order_id   INT PRIMARY KEY,
  customer   TEXT NOT NULL,
  amount     NUMERIC(10,2) NOT NULL,
  status     TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.orders (order_id, customer, amount, status)
SELECT g, 'customer_' || g, round((g * 7.25)::numeric, 2), 'new'
FROM generate_series(1, 100) AS g;

CREATE PUBLICATION olake_pub FOR TABLE public.orders;
SELECT pg_create_logical_replication_slot('olake_slot', 'pgoutput');
```


运行脚本：

```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < setup.sql
```


在 OLake 读取之前，复制槽会一直保留 WAL。移除该数据管道时，请按第 8 步所示删除复制槽。

## 3. 配置 OLake

创建源端配置。使用 `setup.sql` 中为 `olake_user` 设置的密码：

```json title="source.json"
{
  "host": "postgres",
  "port": 5432,
  "database": "shop",
  "username": "olake_user",
  "password": "<olake-user-password>",
  "schemas": ["public"],
  "ssl": { "mode": "disable" },
  "update_method": {
    "type": "CDC",
    "replication_slot": "olake_slot",
    "publication": "olake_pub",
    "initial_wait_time": 120
  },
  "max_threads": 3
}
```


使用 `.env` 中的 RustFS 凭证创建目标端配置：

```json title="destination.json"
{
  "type": "ICEBERG",
  "writer": {
    "catalog_type": "rest",
    "rest_catalog_url": "http://rest:8181",
    "iceberg_s3_path": "s3://my-bucket/warehouse",
    "iceberg_db": "olake",
    "s3_endpoint": "http://rustfs:9000",
    "s3_path_style": true,
    "s3_use_ssl": false,
    "aws_region": "us-east-1",
    "aws_access_key": "<your-access-key>",
    "aws_secret_key": "<your-secret-key>"
  }
}
```


`s3_endpoint` 将 OLake 的写入请求指向 RustFS，`s3_path_style` 启用 RustFS 默认使用的路径风格寻址。其他写入选项请参阅 [OLake REST catalog 参考](https://olake.io/docs/writers/iceberg/catalog/rest/)。

## 4. 检查连接并发现数据表

检查源端。该命令会确认连接和 CDC 前提条件，包括 `wal_level`、复制权限、复制槽和发布：

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --config /mnt/config/source.json
```


检查目标端：

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --destination /mnt/config/destination.json
```


每次检查的最后一行都包含：

```text
"status":"SUCCEEDED"
```


目标端检查只确认 catalog 连接。写入 RustFS 时的错误只会在同步过程中出现。

发现 `public` 模式中的数据表：

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 discover --config /mnt/config/source.json
```


发现命令会在工作目录中写入 `available_streams.json` 和 `selected_streams.json`。`orders` 流默认选择 `cdc` 同步模式：先执行全量加载，再从复制槽读取变更。

## 5. 运行首次同步

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json
```


输出中包含：

```text
Total records read: 100
```


OLake 会创建 Iceberg 命名空间 `postgres_shop_public` 和表 `orders`，并将复制位置写入 `state.json`。

## 6. 捕获变更

插入三行、更新两行并删除一行：

```sql title="changes.sql"
INSERT INTO public.orders (order_id, customer, amount, status)
VALUES (101, 'customer_101', 12.50, 'new'),
       (102, 'customer_102', 40.00, 'new'),
       (103, 'customer_103', 99.99, 'new');
UPDATE public.orders SET status = 'shipped', updated_at = now() WHERE order_id IN (1, 2);
DELETE FROM public.orders WHERE order_id = 3;
```


```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < changes.sql
```


使用保存的状态再次运行同步：

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json \
  --state /mnt/config/state.json
```


输出中包含这六条变更：

```text
Total records read: 6
```


OLake 按主键应用插入和更新。被删除的行会保留在表中，其 `_op_type` 为 `d`；插入行和更新行的 `_op_type` 分别为 `c` 和 `u`。

## 7. 验证 RustFS 中的对象

使用存储桶初始化容器列出表文件：

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc find rustfs/my-bucket/warehouse/postgres_shop_public'
```


输出中包含 `warehouse/postgres_shop_public/orders/data/` 下的 Parquet 数据文件，以及 `warehouse/postgres_shop_public/orders/metadata/` 下的 Iceberg 元数据文件。你也可以在 `http://localhost:9001` 的 RustFS 控制台中查看 `my-bucket`。

如需将数据行与源库进行比对，可在宿主机上使用 [DuckDB](https://duckdb.org/docs/stable/core_extensions/iceberg/overview) 及其 `iceberg` 和 `httpfs` 扩展查询该表。保存以下脚本并替换凭证占位符：

```sql title="verify.sql"
INSTALL iceberg;
LOAD iceberg;
INSTALL httpfs;
LOAD httpfs;

CREATE SECRET rustfs (
  TYPE s3,
  KEY_ID '<your-access-key>',
  SECRET '<your-secret-key>',
  ENDPOINT 'localhost:9000',
  URL_STYLE 'path',
  USE_SSL false,
  REGION 'us-east-1'
);

ATTACH 'my-bucket' AS lake (TYPE iceberg, ENDPOINT 'http://localhost:8181', AUTHORIZATION_TYPE 'none');

SELECT count(*) AS live_rows, sum(amount) AS total_amount
FROM lake.postgres_shop_public.orders
WHERE _op_type <> 'd';
```


```bash
duckdb -c ".read verify.sql"
```


查询会排除被删除的行，返回的值与在 PostgreSQL 中执行 `SELECT count(*), sum(amount) FROM public.orders;` 的结果一致：

```text
┌───────────┬───────────────┐
│ live_rows │ total_amount  │
│   int64   │ decimal(38,2) │
├───────────┼───────────────┤
│       102 │      36743.24 │
└───────────┴───────────────┘
```


## 8. 停止或重置

如果保留 PostgreSQL 数据库但不再复制它，请先删除复制槽，避免其继续保留 WAL：

```bash
docker compose exec postgres psql -U postgres -d shop -c "SELECT pg_drop_replication_slot('olake_slot');"
```


停止容器但不删除它们：

```bash
docker compose stop
```


REST catalog fixture 将 catalog 保存在容器内部。`docker compose down` 会删除容器，catalog 也随之删除，但表文件仍保留在 RustFS 中。如需删除容器、RustFS 数据和源数据库，请显式加上 `--volumes`：

```bash
docker compose down --volumes
```


## 故障排查

### 同步失败并提示 `Connect to localhost:9000` 和 `Connection refused`

在 OLake 容器内，`localhost` 指向该容器本身。请将 `s3_endpoint` 设置为 `http://rustfs:9000`，并使用 `--network rustfs-olake_default` 运行 OLake。

### 源端检查报告 `required CDC prerequisites not met`

该消息会指出未通过的前提条件，输出中的 `prerequisites` 列表也会将其标记为 `"passed":false`。请确认 PostgreSQL 以 `wal_level=logical` 运行，`olake_user` 具有 `REPLICATION` 属性，并且 `olake_slot` 和 `olake_pub` 存在于 `shop` 数据库中。

## 下一步

- 在启用更多 OLake 功能前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [OLake PostgreSQL 连接器文档](https://olake.io/docs/connectors/postgres/)，了解增量同步、其他同步模式以及托管 PostgreSQL 服务的配置。
