---
title: "OLake"
description: "OLake を使い、変更データキャプチャで PostgreSQL のテーブルを RustFS に格納された Apache Iceberg テーブルへレプリケートします。"
---

このガイドでは、Apache Iceberg テーブルまたは Parquet ファイルをオブジェクトストレージに書き込むオープンソースの EL（Extract-Load）プラットフォームである [OLake](https://olake.io/docs/) を **RustFS** に接続します。最初のフルロードで PostgreSQL のテーブルを Iceberg テーブルへレプリケートし、その後、変更データキャプチャ（CDC）で挿入、更新、削除を取り込みます。Iceberg REST カタログがテーブルのメタデータを管理し、RustFS がメタデータファイルとデータファイルを保存します。この手順は OLake `v1.3.1`（`olakego/source-postgres`）、`apache/iceberg-rest-fixture:1.10.1`、PostgreSQL 17 を使い、`rustfs/rustfs:1.1.0` で検証しました。

Docker と Compose プラグインが必要です。この構成はローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Postgres["PostgreSQL"] -->|"full load and CDC"| OLake["OLake"]
	OLake -->|"REST catalog API"| Catalog["Iceberg REST catalog"]
	OLake -->|"S3 API"| RustFS["RustFS :9000"]
	Catalog -->|"S3FileIO"| RustFS
```


OLake はテーブルを読み取った後、PostgreSQL の論理レプリケーションスロットから変更をストリーミングします。Iceberg テーブルを REST カタログに登録し、Parquet データファイルと Iceberg メタデータを RustFS の `s3://my-bucket/warehouse` に書き込みます。

## 1. プロジェクトファイルを作成する

作業ディレクトリを作成します。

```bash
mkdir rustfs-olake
cd rustfs-olake
```


環境ファイルを作成し、プレースホルダーを置き換えます。

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
POSTGRES_PASSWORD=<your-postgres-password>
```


`.env` はソース管理にコミットしないでください。

Compose ファイルを作成します。RustFS、一度だけ実行するバケット初期化サービス、Iceberg REST カタログ、論理レプリケーションを有効にした PostgreSQL ソースを起動します。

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


サービスを起動し、`create-bucket` サービスが終了コード `0` で終了したことを確認します。

```bash
docker compose up -d
docker compose ps -a
```


Compose のプロジェクト名により、すべてのサービスが `rustfs-olake_default` ネットワークに接続されます。以降の手順で OLake もこのネットワークに参加するため、`http://rustfs:9000` で RustFS に、`http://rest:8181` でカタログにアクセスできます。

## 2. PostgreSQL ソースを準備する

OLake 用のレプリケーションユーザー、100 行のサンプルテーブル、パブリケーション、論理レプリケーションスロットを作成します。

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


スクリプトを実行します。

```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < setup.sql
```


レプリケーションスロットは、OLake が読み取るまで WAL を保持します。パイプラインを削除するときは、手順 8 のとおりスロットを削除してください。

## 3. OLake を設定する

ソース設定を作成します。`setup.sql` で設定した `olake_user` のパスワードを使用します。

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


`.env` の RustFS 認証情報を使って、デスティネーション設定を作成します。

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


`s3_endpoint` は OLake の書き込み先を RustFS に向け、`s3_path_style` は RustFS がデフォルトで使用するパススタイルのアドレス指定を有効にします。その他のライターオプションについては、[OLake の REST カタログリファレンス](https://olake.io/docs/writers/iceberg/catalog/rest/)を参照してください。

## 4. 接続を確認してテーブルを検出する

ソースを確認します。このコマンドは接続と CDC の前提条件（`wal_level`、レプリケーション権限、スロット、パブリケーション）を確認します。

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --config /mnt/config/source.json
```


デスティネーションを確認します。

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --destination /mnt/config/destination.json
```


各確認の最終行には次の内容が含まれます。

```text
"status":"SUCCEEDED"
```


デスティネーションの確認でわかるのはカタログへの接続だけです。RustFS への書き込みエラーは同期中にのみ表示されます。

`public` スキーマのテーブルを検出します。

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 discover --config /mnt/config/source.json
```


検出により、作業ディレクトリに `available_streams.json` と `selected_streams.json` が書き込まれます。`orders` ストリームは `cdc` 同期モードで選択されます。このモードは最初にフルロードを実行し、その後レプリケーションスロットから変更を読み取ります。

## 5. 初回同期を実行する

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json
```


出力には次の内容が含まれます。

```text
Total records read: 100
```


OLake は Iceberg の名前空間 `postgres_shop_public` とテーブル `orders` を作成し、レプリケーション位置を `state.json` に書き込みます。

## 6. 変更を取り込む

3 行を挿入し、2 行を更新し、1 行を削除します。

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


保存した状態を指定して、同期を再度実行します。

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json \
  --state /mnt/config/state.json
```


出力には 6 件の変更が含まれます。

```text
Total records read: 6
```


OLake は主キーに基づいて挿入と更新を適用します。削除された行は `_op_type` が `d` の行としてテーブルに残り、挿入された行と更新された行の `_op_type` はそれぞれ `c` と `u` になります。

## 7. RustFS 内のオブジェクトを確認する

バケット初期化コンテナを使って、テーブルのファイルを一覧表示します。

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc find rustfs/my-bucket/warehouse/postgres_shop_public'
```


出力には、`warehouse/postgres_shop_public/orders/data/` 配下の Parquet データファイルと、`warehouse/postgres_shop_public/orders/metadata/` 配下の Iceberg メタデータファイルが含まれます。`http://localhost:9001` の RustFS コンソールで `my-bucket` を確認することもできます。

ソースと行を比較するには、ホストから [DuckDB](https://duckdb.org/docs/stable/core_extensions/iceberg/overview) とその `iceberg` および `httpfs` 拡張機能を使ってテーブルをクエリします。次のスクリプトを保存し、認証情報のプレースホルダーを置き換えます。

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


クエリは削除された行を除外し、PostgreSQL で `SELECT count(*), sum(amount) FROM public.orders;` を実行した場合と同じ値を返します。

```text
┌───────────┬───────────────┐
│ live_rows │ total_amount  │
│   int64   │ decimal(38,2) │
├───────────┼───────────────┤
│       102 │      36743.24 │
└───────────┴───────────────┘
```


## 8. 停止またはリセットする

PostgreSQL データベースを残したままレプリケーションを停止する場合は、WAL が保持され続けないよう、最初にレプリケーションスロットを削除します。

```bash
docker compose exec postgres psql -U postgres -d shop -c "SELECT pg_drop_replication_slot('olake_slot');"
```


コンテナを削除せずに停止します。

```bash
docker compose stop
```


REST カタログのフィクスチャは、カタログをコンテナ内に保持します。`docker compose down` はコンテナを削除し、カタログも一緒に削除されますが、テーブルファイルは RustFS に残ります。コンテナ、RustFS のデータ、ソースデータベースを削除するには、`--volumes` を明示的に指定します。

```bash
docker compose down --volumes
```


## トラブルシューティング

### 同期が `Connect to localhost:9000` と `Connection refused` で失敗する

OLake コンテナ内では、`localhost` はそのコンテナ自体を指します。`s3_endpoint` を `http://rustfs:9000` に設定し、`--network rustfs-olake_default` を指定して OLake を実行します。

### ソースの確認で `required CDC prerequisites not met` が報告される

メッセージには満たされていない前提条件が示され、出力の `prerequisites` リストでは該当項目が `"passed":false` になります。PostgreSQL が `wal_level=logical` で動作していること、`olake_user` に `REPLICATION` 属性があること、`shop` データベースに `olake_slot` と `olake_pub` が存在することを確認してください。

## 次のステップ

- 追加の OLake 機能を採用する前に、[S3 互換性に関する注意](/ja/administration/protocols/s3)を確認します。
- [アクセスキー管理](/ja/security-compliance/iam/access-token)で、本番用の専用認証情報を作成します。
- 増分同期、その他の同期モード、マネージド PostgreSQL サービスについては、[OLake の PostgreSQL コネクタのドキュメント](https://olake.io/docs/connectors/postgres/)を参照してください。
