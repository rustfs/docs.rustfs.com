---
title: "OLake"
description: "OLake Go と Iceberg REST カタログを使い、データベースのテーブルを Apache Iceberg テーブルとして RustFS バケットに書き込みます。"
---

[OLake Go](https://olake.io/docs/) は、Apache Iceberg テーブルまたは Parquet ファイルをオブジェクトストレージに書き込むオープンソースの EL（Extract-Load）プラットフォームです。Incremental Sync、Change Data Capture（CDC）、およびステートフルで再開可能な同期をサポートしています。

このガイドでは、データベースのテーブルを Iceberg テーブルとして RustFS バケットに書き込みます。Iceberg REST カタログがテーブルのメタデータを管理します。この構成はローカルでの統合テスト用であり、本番環境向けではありません。

## 前提条件

- Docker と Compose プラグイン
- データベース用の `source.json` を含む設定フォルダー。PostgreSQL については [OLake Go PostgreSQL ソース](https://olake.io/docs/connectors/postgres/)を参照してください。

## RustFS と REST カタログを起動する

設定フォルダーに `.env` を作成し、2 つのプレースホルダーを置き換えます。

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

`compose.yaml` を作成します。RustFS、1 回だけ実行するバケット初期化サービス、Iceberg REST カタログを起動します。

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

サービスを起動します。

```bash
docker compose up -d
```

## 宛先を設定する

設定フォルダーに、`.env` のキーを使って `destination.json` を作成します。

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

`rest` と `rustfs` は Compose のサービス名です。以下のコマンドは OLake Go を `rustfs-olake_default` ネットワーク上で実行するため、OLake Go はこれらのサービスに接続できます。`s3_path_style` は、バケット名をホスト名ではなく URL のパスに含めます。RustFS はデフォルトでパススタイルのアドレス指定を使います。

宛先を確認します。`[SOURCE-TYPE]` をソースに置き換えます（例: `postgres`）。

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
check \
--destination /mnt/config/destination.json
```

確認に成功すると、`"status":"SUCCEEDED"` を含む `connectionStatus` 行が出力されます。

## 同期を実行する

ソース内のテーブルを検出します。

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
discover \
--config /mnt/config/source.json
```

最初の同期を開始します。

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

最初の同期で、設定フォルダーに `state.json` が書き込まれます。以降の CDC 同期または増分同期では、同じコマンドに `--state /mnt/config/state.json` を追加します。

## ファイルを確認する

RustFS Console の `http://localhost:9001` を開き、`.env` のキーでサインインします。`my-bucket` では、各テーブルに `warehouse/` 配下のフォルダーがあります（例: `warehouse/postgres_shop_public/orders/`）。その中に `data` フォルダーと `metadata` フォルダーがあります。

## 次のステップ

- その他の writer オプションについては、[OLake の REST カタログのドキュメント](https://olake.io/docs/writers/iceberg/catalog/rest/)を参照してください。
- [アクセスキーの管理](/ja/security-compliance/iam/access-token)で、専用の認証情報を作成します。
