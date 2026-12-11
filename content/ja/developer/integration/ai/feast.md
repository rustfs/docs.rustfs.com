---
title: "Feast"
description: "Feast のフィーチャーレジストリとオフライン Parquet ソースを RustFS バケットに保存します。"
---

このガイドでは、オープンソースのフィーチャーストアである [Feast](https://github.com/feast-dev/feast) を **RustFS** に接続し、2 つのストレージ役割を同時に担わせます。フィーチャーレジストリ（`registry.db`）をバケット上に配置し、オフラインのフィーチャーソースも同じバケット内の Parquet ファイルとして管理します。フィーチャーリポジトリを適用し、RustFS からオンラインストアへフィーチャーをマテリアライズして読み戻します。この手順は Feast `0.67.0` で検証済みです。

Python 3.10 以上が必要です。このデプロイはローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Apply["feast apply"] -->|"registry.db"| RustFS["RustFS :9000"]
	RustFS -->|"parquet offline read"| Materialize["feast materialize"]
	Materialize -->|"features"| Online["SQLite online store"]
	Query["get_online_features"] --> Online
```

レジストリストアは boto3 でバケット内の `registry.db` を読み書きし、ファイルオフラインストアは s3fs で Parquet を読み取ります。どちらもカスタムエンドポイントに対応しているため、フィーチャー履歴レイヤー全体をバケット上に配置し、オンラインストアのみをローカルに残せます。

## 1. S3 サポート付きの Feast をインストールする

ベースパッケージには S3 クライアントが含まれないため、明示的にインストールします。

```bash
python3 -m venv .venv
./.venv/bin/pip install feast boto3 s3fs
```

接続プレースホルダーをすべて置き換えたうえで、オフラインのフィーチャーデータをアップロードします。

```bash
aws s3 cp driver_stats.parquet s3://my-bucket/feast/driver_stats.parquet \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 2. リポジトリを設定する

リポジトリ設定ファイルを作成します。レジストリには通常の `s3://` URI を指定し、エンドポイントの上書きは環境変数 `FEAST_S3_ENDPOINT_URL` で行います。一方、データソース側では `s3_endpoint_override` でエンドポイントを個別に指定します。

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

レジストリクライアント向けにエンドポイントと認証情報をエクスポートします。

```bash
export FEAST_S3_ENDPOINT_URL=http://<your-rustfs-endpoint>:9000
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
```

## 3. リポジトリを適用してマテリアライズする

`feast apply` が `registry.db` をバケットへ書き込み、`materialize-incremental` が RustFS 上の Parquet フィーチャーをローカルのオンラインストアへ読み込みます。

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

レジストリのオブジェクトが RustFS に保存されていることを確認します。

```bash
aws s3 ls s3://my-bucket/feast/ \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:57:58       1322 registry.db
2026-11-01 13:56:43       3680 driver_stats.parquet
```

![RustFS Console 上の Feast レジストリとフィーチャーデータ](./images/rustfs-feast-registry.png)

## 4. フィーチャーを読み戻す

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

返却されたフィーチャーは、RustFS に保存されている Parquet ファイルからマテリアライズされたデータです。

## 5. 停止またはリセット

リポジトリのオブジェクトを削除するには、次を実行します。

```bash
aws s3 rm s3://my-bucket/feast --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### `Could not import module 'feast.infra.registry.s3'`

S3 レジストリストアには `boto3` が必要ですが、Feast のベースパッケージには含まれていません。`pip install boto3`（オフラインストアを使う場合は `s3fs` も併せて）を実行すると解決します。

### マテリアライズ時に `Install s3fs to access S3`

ファイルオフラインストアは `s3fs` 経由で Parquet を読み取ります。手順 1 のとおり、`boto3` と一緒にインストールしてください。

### レジストリの S3 ストアがエンドポイントを無視する

レジストリは環境変数 `FEAST_S3_ENDPOINT_URL` のみをエンドポイントとして参照し、標準の `AWS_ENDPOINT_URL` は認識しません。また、`FileSource` には個別に `s3_endpoint_override` を指定する必要があります。両方を設定してください。

### エンティティキーのシリアライズに関する非推奨警告

`feature_store.yaml` で `entity_key_serialization_version: 3` を設定してください。3 未満のバージョンは新規のオンラインストアでは拒否されます。

## 次のステップ

- 本番用のレジストリをバケットに接続する前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [Feast ドキュメント](https://docs.feast.dev/)を参照し、同じバケットでストリーミングソース、フィーチャーサービング、および代替レジストリの構成を確認します。
