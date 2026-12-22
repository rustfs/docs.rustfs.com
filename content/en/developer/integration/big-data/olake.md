---
title: "OLake"
description: "Replicate PostgreSQL tables with change data capture into Apache Iceberg tables stored in RustFS using OLake."
---

This guide connects [OLake](https://olake.io/docs/), an open-source EL (Extract-Load) platform that writes Apache Iceberg tables or Parquet files to object storage, to **RustFS**. You will replicate a PostgreSQL table into an Iceberg table with an initial full load, then capture inserts, updates, and deletes with change data capture (CDC). An Iceberg REST catalog keeps the table metadata, and RustFS stores the metadata and data files. The workflow was verified with OLake `v1.3.1` (`olakego/source-postgres`), `apache/iceberg-rest-fixture:1.10.1`, and PostgreSQL 17 against `rustfs/rustfs:1.1.0`.

You need Docker with the Compose plugin. This deployment is intended for local integration testing, not production.

## Architecture

```mermaid
flowchart LR
	Postgres["PostgreSQL"] -->|"full load and CDC"| OLake["OLake"]
	OLake -->|"REST catalog API"| Catalog["Iceberg REST catalog"]
	OLake -->|"S3 API"| RustFS["RustFS :9000"]
	Catalog -->|"S3FileIO"| RustFS
```

OLake reads the table and then streams changes from a PostgreSQL logical replication slot. It registers the Iceberg table in the REST catalog and writes the Parquet data files and Iceberg metadata to `s3://my-bucket/warehouse` in RustFS.

## 1. Create the project files

Create a working directory:

```bash
mkdir rustfs-olake
cd rustfs-olake
```

Create an environment file and replace the placeholders:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
POSTGRES_PASSWORD=<your-postgres-password>
```

Do not commit `.env` to source control.

Create the Compose file. It runs RustFS, a one-time bucket initializer, the Iceberg REST catalog, and a PostgreSQL source with logical replication enabled:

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

Start the services and confirm that the `create-bucket` service exits with code `0`:

```bash
docker compose up -d
docker compose ps -a
```

The Compose project name puts every service on the `rustfs-olake_default` network. OLake joins this network in the following steps, so it reaches RustFS at `http://rustfs:9000` and the catalog at `http://rest:8181`.

## 2. Prepare the PostgreSQL source

Create a replication user for OLake, a sample table with 100 rows, a publication, and a logical replication slot:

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

Run the script:

```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < setup.sql
```

The replication slot retains WAL until OLake reads it. Drop the slot when you remove the pipeline, as shown in step 8.

## 3. Configure OLake

Create the source configuration. Use the `olake_user` password from `setup.sql`:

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

Create the destination configuration with the RustFS credentials from `.env`:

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

`s3_endpoint` directs OLake's writes to RustFS, and `s3_path_style` enables the path-style addressing that RustFS uses by default. See the [OLake REST catalog reference](https://olake.io/docs/writers/iceberg/catalog/rest/) for the other writer options.

## 4. Check the connections and discover the table

Check the source. The command confirms the connection and the CDC prerequisites, including `wal_level`, the replication privilege, the slot, and the publication:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --config /mnt/config/source.json
```

Check the destination:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --destination /mnt/config/destination.json
```

Each check ends with a line that contains:

```text
"status":"SUCCEEDED"
```

The destination check confirms the catalog connection. Write errors in RustFS appear only during a sync.

Discover the tables in the `public` schema:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 discover --config /mnt/config/source.json
```

Discovery writes `available_streams.json` and `selected_streams.json` to the working directory. The `orders` stream is selected with the `cdc` sync mode, which runs a full load first and then reads changes from the replication slot.

## 5. Run the initial sync

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json
```

The output includes:

```text
Total records read: 100
```

OLake creates the Iceberg namespace `postgres_shop_public` and the table `orders`, and writes `state.json` with the replication position.

## 6. Capture changes

Insert three rows, update two rows, and delete one row:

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

Run the sync again with the saved state:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json \
  --state /mnt/config/state.json
```

The output includes the six changes:

```text
Total records read: 6
```

OLake applies inserts and updates by primary key. A deleted row stays in the table with `_op_type` set to `d`, and inserted and updated rows have `_op_type` set to `c` and `u`.

## 7. Verify objects in RustFS

List the table files using the bucket-initializer container:

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc find rustfs/my-bucket/warehouse/postgres_shop_public'
```

The output includes Parquet data files under `warehouse/postgres_shop_public/orders/data/` and Iceberg metadata files under `warehouse/postgres_shop_public/orders/metadata/`. You can also inspect `my-bucket` in the RustFS Console at `http://localhost:9001`.

To compare the rows with the source, query the table from the host with [DuckDB](https://duckdb.org/docs/stable/core_extensions/iceberg/overview) and its `iceberg` and `httpfs` extensions. Save the following script and replace the credential placeholders:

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

The query excludes the deleted row and returns the same values as `SELECT count(*), sum(amount) FROM public.orders;` in PostgreSQL:

```text
┌───────────┬───────────────┐
│ live_rows │ total_amount  │
│   int64   │ decimal(38,2) │
├───────────┼───────────────┤
│       102 │      36743.24 │
└───────────┴───────────────┘
```

## 8. Stop or reset

If you keep the PostgreSQL database but stop replicating it, drop the replication slot first so that it does not retain WAL:

```bash
docker compose exec postgres psql -U postgres -d shop -c "SELECT pg_drop_replication_slot('olake_slot');"
```

Stop the containers without removing them:

```bash
docker compose stop
```

The REST catalog fixture keeps its catalog inside the container. `docker compose down` removes the container and the catalog with it, while the table files remain in RustFS. To delete the containers, the RustFS data, and the source database, explicitly include `--volumes`:

```bash
docker compose down --volumes
```

## Troubleshooting

### The sync fails with `Connect to localhost:9000` and `Connection refused`

Inside the OLake container, `localhost` refers to that container. Set `s3_endpoint` to `http://rustfs:9000` and run OLake with `--network rustfs-olake_default`.

### The source check reports `required CDC prerequisites not met`

The message names the failed prerequisite, and the `prerequisites` list in the output marks it with `"passed":false`. Confirm that PostgreSQL runs with `wal_level=logical`, that `olake_user` has the `REPLICATION` attribute, and that `olake_slot` and `olake_pub` exist in the `shop` database.

## Next steps

- Review the [S3 compatibility notes](/administration/protocols/s3) before adopting additional OLake features.
- Create dedicated production credentials with [Access Key Management](/security-compliance/iam/access-token).
- See the [OLake PostgreSQL connector documentation](https://olake.io/docs/connectors/postgres/) for incremental sync, other sync modes, and managed PostgreSQL services.
