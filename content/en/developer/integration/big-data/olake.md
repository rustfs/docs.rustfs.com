---
title: "OLake"
description: "Write database tables as Apache Iceberg tables to a RustFS bucket with OLake Go and an Iceberg REST catalog."
---

[OLake Go](https://olake.io/docs/) is an open-source EL (Extract-Load) platform that writes Apache Iceberg tables or Parquet files to object storage. It supports Incremental Sync, Change Data Capture (CDC), and stateful, resumable syncs.

This guide writes Iceberg tables from a database to a RustFS bucket. An Iceberg REST catalog keeps the table metadata. This deployment is intended for local integration testing, not production.

## Prerequisites

- Docker with the Compose plugin
- A config folder with a `source.json` for your database. For PostgreSQL, see the [OLake Go PostgreSQL source](https://olake.io/docs/connectors/postgres/).

## Start RustFS and the REST catalog

In the config folder, create `.env` and replace both placeholders:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Create `compose.yaml`. It runs RustFS, a one-time bucket initializer, and the Iceberg REST catalog:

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

Start the services:

```bash
docker compose up -d
```

## Configure the destination

In the config folder, create `destination.json` with the keys from `.env`:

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

`rest` and `rustfs` are the Compose service names. OLake Go reaches them because the commands below run it on the `rustfs-olake_default` network. `s3_path_style` puts the bucket name in the URL path instead of the hostname. RustFS uses path-style addressing by default.

Check the destination. Replace `[SOURCE-TYPE]` with your source, for example `postgres`:

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
check \
--destination /mnt/config/destination.json
```

A passing check prints a `connectionStatus` line with `"status":"SUCCEEDED"`.

## Run a sync

Discover the tables in your source:

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
discover \
--config /mnt/config/source.json
```

Start the first sync:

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

The first sync writes `state.json` to the config folder. For later CDC or incremental syncs, add `--state /mnt/config/state.json` to the same command.

## Check the files

Open the RustFS Console at `http://localhost:9001` and sign in with the keys from `.env`. In `my-bucket`, each table has a folder under `warehouse/`, for example `warehouse/postgres_shop_public/orders/`, with `data` and `metadata` folders in it.

## Next steps

- See the [OLake REST catalog documentation](https://olake.io/docs/writers/iceberg/catalog/rest/) for the other writer options.
- Create dedicated credentials with [Access Key Management](/security-compliance/iam/access-token).
