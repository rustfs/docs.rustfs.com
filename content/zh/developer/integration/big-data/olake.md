---
title: "OLake"
description: "使用 OLake Go 和 Iceberg REST catalog，将数据库表作为 Apache Iceberg 表写入 RustFS 存储桶。"
---

[OLake Go](https://olake.io/docs/) 是一个开源的 EL（Extract-Load）平台，可将 Apache Iceberg 表或 Parquet 文件写入对象存储。它支持增量同步（Incremental Sync）、变更数据捕获（CDC）以及有状态、可恢复的同步。

本指南将数据库中的表作为 Iceberg 表写入 RustFS 存储桶。Iceberg REST catalog 负责保存表元数据。本部署仅用于本地集成测试，不适用于生产环境。

## 前提条件

- 安装 Docker 及其 Compose 插件
- 一个配置文件夹，其中包含数据库的 `source.json`。PostgreSQL 请参阅 [OLake Go PostgreSQL 源](https://olake.io/docs/connectors/postgres/)。

## 启动 RustFS 和 REST catalog

在配置文件夹中创建 `.env`，并替换两个占位符：

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

创建 `compose.yaml`。它会运行 RustFS、一个一次性的存储桶初始化服务和 Iceberg REST catalog：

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

volumes:
  rustfs-data:
```

启动服务：

```bash
docker compose up -d
```

## 配置目标端

在配置文件夹中创建 `destination.json`，并填入 `.env` 中的密钥：

```json title="destination.json"
{
  "type": "ICEBERG",
  "writer": {
    "catalog_type": "rest",
    "catalog_name": "olake_iceberg",
    "rest_catalog_url": "http://rest:8181",
    "iceberg_s3_path": "s3://my-bucket/warehouse",
    "s3_endpoint": "http://rustfs:9000",
    "s3_path_style": true,
    "aws_region": "us-east-1",
    "aws_access_key": "<your-access-key>",
    "aws_secret_key": "<your-secret-key>",
    "arrow_writes": false
  }
}
```

`rest` 和 `rustfs` 是 Compose 服务名称。下面的命令会在 `rustfs-olake_default` 网络上运行 OLake Go，因此它可以访问这两个服务。`s3_path_style` 将存储桶名称放在 URL 路径中，而不是主机名中。RustFS 默认使用路径样式（path-style）寻址。

检查目标端。将 `[SOURCE-TYPE]` 替换为你的数据源，例如 `postgres`：

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
check \
--destination /mnt/config/destination.json
```

检查通过时，会输出一行包含 `"status":"SUCCEEDED"` 的 `connectionStatus`。

## 运行同步

发现数据源中的表：

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
discover \
--config /mnt/config/source.json
```

开始首次同步：

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
sync \
--config /mnt/config/source.json \
--selected-streams /mnt/config/selected_streams.json \
--available-streams /mnt/config/available_streams.json \
--destination /mnt/config/destination.json
```

首次同步会把 `state.json` 写入配置文件夹。之后进行 CDC 或增量同步时，在同一命令中添加 `--state /mnt/config/state.json`。

## 检查文件

打开 RustFS 控制台 `http://localhost:9001` 并使用 `.env` 中的密钥登录。在 `my-bucket` 中，每个表在 `warehouse/` 下都有一个文件夹，例如 `warehouse/postgres_shop_public/orders/`，其中包含 `data` 和 `metadata` 文件夹。

## 后续步骤

- 其他写入器选项请参阅 [OLake REST catalog 文档](https://olake.io/docs/writers/iceberg/catalog/rest/)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用凭证。
