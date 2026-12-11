---
title: "Trino"
description: "使用 Trino 与 hive 连接器的文件元存储，查询 RustFS 对象存储中的 CSV 和 Parquet 数据。"
---

本指南通过 Hive 连接器的文件元存储（file metastore）与原生 S3 文件系统，将分布式 SQL 查询引擎 [Trino](https://github.com/trinodb/trino) 接入 **RustFS**。你将创建 schema 与数据表、写入并查询数据，并在 RustFS 中验证对应对象——表元数据与数据文件均持久保存在 RustFS 中。整个流程已在 `trinodb/trino:435` 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装带有 Compose 插件的 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Client["trino CLI"] -->|"SQL"| Trino["Trino :8080"]
	Trino -->|"metadata JSON"| RustFS["RustFS :9000"]
	Trino -->|"data files"| RustFS
	Init["init-bucket job"] -->|"create my-bucket"| RustFS
```

Hive 连接器配合 `hive.metastore=file` 将 schema 与表元数据以 JSON 对象形式保存在 catalog 目录之下；原生 S3 文件系统（`fs.s3.enabled`）则通过明文 HTTP 上的路径式寻址将元数据与数据文件统一写入 RustFS。

## 1. 创建项目文件

创建工作目录：

```bash
mkdir rustfs-trino
cd rustfs-trino
```

创建环境变量文件，并替换两个凭证占位符：

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

请为存储桶配置专用访问凭证，不要将 `.env` 提交至版本控制。

创建 Trino 的 catalog 配置：

```ini title="hive.properties"
connector.name=hive
hive.metastore=file
hive.metastore.catalog.dir=s3://my-bucket/trino-metastore
fs.native-s3.enabled=true
s3.endpoint=http://rustfs:9000
s3.region=us-east-1
s3.path-style-access=true
s3.aws-access-key=<your-access-key>
s3.aws-secret-key=<your-secret-key>
```

`hive.metastore.catalog.dir` 将文件元存储指向存储桶内部，从而使元数据与数据文件均存放在 RustFS 中。`fs.native-s3.enabled` 启用原生 S3 文件系统；对接容器网络端点需开启 `s3.path-style-access`。

创建 Compose 文件：

```yaml title="compose.yaml"
services:
  rustfs:
    image: rustfs/rustfs-x86-musl:v2.3.1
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
    healthcheck:
      test: ["CMD", "curl", "-sf", "http://127.0.0.1:9000/health"]
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 10s
    networks:
      - warehouse

  create-bucket:
    image: rustfs/rc:latest
    depends_on:
      rustfs:
        condition: service_healthy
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
    networks:
      - warehouse

  trino:
    image: trinodb/trino:435
    volumes:
      - ./hive.properties:/etc/trino/catalog/hive.properties:ro
      - metastore-data:/data/metastore
    depends_on:
      create-bucket:
        condition: service_completed_successfully
    networks:
      - warehouse

networks:
  warehouse:

volumes:
  rustfs-data:
  metastore-data:
```

## 2. 启动部署

启动容器前先解析 Compose 文件：

```bash
docker compose config
```

启动服务并等待存储桶初始化任务完成：

```bash
docker compose up -d
docker compose ps -a
```

Trino 服务日志输出 `SERVER STARTED` 即表示已启动。容器以 `trino` 用户（uid 1000）运行，请确保元存储卷可写：

```bash
docker compose exec trino id
docker compose exec trino ls -la /data/metastore
```

## 3. 创建 schema 与表

创建 schema 时请勿指定 location，Trino 会自动将其创建在 RustFS 的 catalog 目录之下：

```bash
docker compose exec trino trino --execute \
  "CREATE SCHEMA hive.demo"
```

建表并插入五行数据：

```bash
docker compose exec trino trino --execute \
  "CREATE TABLE hive.demo.events (id bigint, label varchar) WITH (format = 'parquet')"

docker compose exec trino trino --execute \
  "INSERT INTO hive.demo.events VALUES (1,'alpha'),(2,'bravo'),(3,'charlie'),(4,'delta'),(5,'echo')"
```

```text
INSERT: 5 rows
```

## 4. 查询数据

把数据读回来：

```bash
docker compose exec trino trino --execute \
  "SELECT * FROM hive.demo.events ORDER BY id"
```

```text
"1","alpha"
"2","bravo"
"3","charlie"
"4","delta"
"5","echo"
```

## 5. 在 RustFS 中验证对象

通过存储桶初始化镜像列出元存储前缀：

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc ls rustfs/my-bucket/trino-metastore --recursive'
```

```text
[2026-09-21 01:55:16]      155 B trino-metastore/.demo.trinoSchema
[2026-09-21 01:55:19]      474 B trino-metastore/demo/events/.trinoPermissions/user_trino
[2026-09-21 01:55:25]     1007 B trino-metastore/demo/events/.trinoSchema
[2026-09-21 01:55:25]      432 B trino-metastore/demo/events/20260921_..._cb761cec-...parquet
```

你也可以在 RustFS 控制台中浏览该前缀：

![RustFS 控制台中存储的 Trino 元数据与数据对象](./images/rustfs-trino-objects.png)

## 6. 使用 RustFS S3 Tables

RustFS S3 Tables 提供内置的 Apache Iceberg REST 目录，Trino 可将表存储桶直接用作托管 Iceberg 仓库，底层数据仍存放在 RustFS 中。按 [S3 Tables](/administration/data/s3-tables) 文档启用表存储桶并将 Trino 的 Iceberg 连接器接入 REST 目录：REST 目录 URI 为 `http://<rustfs-host>:9000/iceberg`，warehouse 为存储桶名称，目录请求（AWS Signature Version 4，签名服务名为 `s3`）与 S3 文件访问均采用路径式寻址。

参照 S3 Tables 支持矩阵，Trino 目前仅对目录完成了只读探测；在将该方案用于生产之前，请务必使用实际部署的 Trino 版本自行验证写入兼容性。

## 7. 停止或重置环境

停止容器并保留 RustFS 数据卷：

```bash
docker compose down
```

如需删除已存储的元数据和数据并从空的 RustFS 数据卷开始，请显式加上 `--volumes`：

```bash
docker compose down --volumes
```

## 故障排除

### `fs.native-s3.enabled` 或 `fs.s3.enabled` 的配置错误

原生 S3 文件系统的属性名在不同 Trino 版本间有变化：Trino 435 使用 `fs.native-s3.enabled`，更新的版本使用 `fs.s3.enabled`。本指南锁定 `trinodb/trino:435`，请使用 `fs.native-s3.enabled`。

### 建表时报错 "Table directory must be ..."

文件元存储要求表存储位置位于 `hive.metastore.catalog.dir` 之下。创建 schema 时请勿指定 location，或将其指向同一存储桶前缀内的目录。

### Hive CSV 存储格式仅支持 VARCHAR

CSV 格式不支持非字符串列。如本指南所示，有类型的表请使用 `format = 'parquet'`。

### 返回 AccessDenied 或 403 响应

确认 `hive.properties` 中的凭证与 RustFS 凭证一致，并确认 `create-bucket` 任务已成功完成：

```bash
docker compose logs create-bucket
```

## 后续步骤

- 在使用其他 S3 操作前，请先查阅 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Trino 文档](https://trino.io/docs/current/)连接 BI 工具并添加对象存储 catalog。
