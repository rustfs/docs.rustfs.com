---
title: "Qdrant"
description: "S3 バックエンドのスナップショットストレージを使用して、Qdrant コレクションスナップショットを RustFS バケットに保存します。"
---

このガイドでは、AI 検索と RAG 向けのオープンソースのベクトルデータベースである [Qdrant](https://github.com/qdrant/qdrant) を、スナップショットの保存先として **RustFS** に接続します。S3 バックエンドのスナップショットを有効化し、ベクトルを含むコレクションを作成してスナップショットをバケットへアップロードした後、新規ノードへリストアします。この手順は、パススタイルアクセスで RustFS バケットへスナップショットを書き込む `qdrant/qdrant:v1.20.0` で検証済みです。

Docker が必要です。このデプロイはローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	API["Qdrant REST :6333"] -->|"snapshot"| S3["RustFS :9000"]
	S3 -->|"recover"| Fresh["Fresh Qdrant node"]
```

`snapshots_storage: s3` を有効にすると、各コレクションスナップショットは `<prefix>/snapshots/<collection>/` の下にバケットへアップロードされます。同じバケットを指す新しいノードは、ローカルファイルなしで任意のコレクションを再構築できます。

## 1. Qdrant を RustFS に向ける

スナップショットストレージは環境変数で設定します。`QDRANT__` プレフィックスが設定ツリーに対応し、`S3_CONFIG__ENDPOINT_URL` が MinIO 互換などの S3 互換ストレージ向けカスタムエンドポイントのフィールドです。バケットは事前に作成してください。プレフィックスは空でも構いません。

```bash
docker run -d --name qdrant -p 6333:6333 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__SNAPSHOTS_STORAGE=s3 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__BUCKET=my-bucket \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__PREFIX=qdrant \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__REGION=us-east-1 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ACCESS_KEY=<your-access-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__SECRET_KEY=<your-secret-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ENDPOINT_URL=http://<your-rustfs-endpoint>:9000 \
  qdrant/qdrant:v1.20.0
```

:::note[QDRANT__STORAGE__SNAPSHOTS_CONFIG のパスを使う]

リリース済みの Qdrant では設定は `storage.snapshots_config` の下にあり（`storage.snapshots` ではない）、S3 セクションのエンドポイントキーは `endpoint_url` です。古いキー名の `custom_config.yaml` をマウントしてもエラーを出さずに無視され、スナップショットはローカルの `./snapshots` に書き込まれ続けます。設定が切り替わったことは、スナップショット作成後にローカルディレクトリが空のままであることで確認できます。

:::

## 2. コレクションを作成してスナップショットを取る

コレクションを作成し、ポイントを挿入してスナップショットを要求します。

```bash
curl -s -X PUT http://localhost:6333/collections/demo \
  -H "Content-Type: application/json" \
  -d '{"vectors":{"size":4,"distance":"Dot"}}'

curl -s -X PUT "http://localhost:6333/collections/demo/points?wait=true" \
  -H "Content-Type: application/json" \
  -d '{"points":[{"id":1,"vector":[0.1,0.2,0.3,0.4],"payload":{"city":"Berlin"}},{"id":2,"vector":[0.9,0.8,0.7,0.6],"payload":{"city":"Tokyo"}}]}'

curl -s -X POST http://localhost:6333/collections/demo/snapshots
```

```json
{"result":{"name":"demo-8437507706552082-2026-11-01-13-31-15-0.snapshot","size":64512},"status":"ok"}
```

接続プレースホルダーをすべて置き換えたうえで、スナップショットのオブジェクトが RustFS に保存されたことを確認します。

```bash
aws s3 ls s3://my-bucket/qdrant/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:31:15  64512 qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot
```

![RustFS Console 上の Qdrant スナップショットのオブジェクト](./images/rustfs-qdrant-snapshots.png)

## 3. 新規ノードでリストアする

スナップショットは同名のコレクションへリストアされます。同じバケットを指すようにローカルノードを初期化（または 2 台目を起動）し、RustFS からスナップショットをダウンロードしてリカバリー API に渡します。

```bash
aws s3 cp "s3://my-bucket/qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot" . \
  --endpoint-url http://<your-rustfs-endpoint>:9000

curl -s -X POST "http://localhost:6333/collections/demo/snapshots/upload?priority=snapshot" \
  -F "snapshot=@demo-8437507706552082-2026-11-01-13-31-15-0.snapshot"
```

リストアされたデータを確認します。

```bash
curl -s -X POST http://localhost:6333/collections/demo/points/scroll \
  -H "Content-Type: application/json" -d '{"limit":2,"with_payload":true}'
```

```json
{"result":{"points":[{"id":1,"payload":{"city":"Berlin"}},{"id":2,"payload":{"city":"Tokyo"}}]},"status":"ok"}
```

ベクトルもペイロードも、RustFS に保存されたスナップショットから完全に復元されます。

## 4. 停止またはリセット

バケット内のオブジェクトを残したままデモ環境を削除するには、次を実行します。

```bash
docker rm -f qdrant
```

保存済みスナップショットを削除するには、次を実行します。

```bash
aws s3 rm s3://my-bucket/qdrant --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### スナップショットがコンテナの `/qdrant/snapshots` に出力され続ける

ストレージの切り替えが適用されていません。変数のパスが違うか、古い設定ファイルが上書きしています。手順 1 の `QDRANT__STORAGE__SNAPSHOTS_CONFIG__*` 変数を正確に使ってコンテナを再起動し、その後ローカルのスナップショットディレクトリが空のままであることを確認してください。

### `Wrong input: Snapshot is not compatible with existing collection`

復元先のコレクションが別スキーマで既に存在します。リストア前に空または古いコレクションを削除してください。アップロード API がスナップショットからコレクションを作成します。

### スナップショット作成後にバケットが空

バケット名かエンドポイントが誤りです。エンドポイントにはスキームを含める必要があり、バケットは事前に存在している必要があります。オブジェクトキーは `<prefix>/snapshots/<collection>/<name>.snapshot` になるため、再帰的に一覧表示してください。

## 次のステップ

- スナップショットバックアップを計画する前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [Qdrant スナップショットのドキュメント](https://qdrant.tech/documentation/snapshots/)を参照し、同じバケットでフルストレージスナップショット、シャード単位のスナップショット、およびバージョン互換性を確認します。
