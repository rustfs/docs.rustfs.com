---
title: "RAGFlow"
description: "RAGFlow でアップロードしたドキュメントとワークスペース状態を RustFS バケットに保存します。"
---

このガイドでは、オープンソースの RAG エンジンである [RAGFlow](https://github.com/infiniflow/ragflow) を、オブジェクトストレージとして **RustFS** に接続します。RAGFlow は MinIO 互換のクライアント設定を通じて、アップロードされたすべてのドキュメントと解析成果物を S3 互換ストレージに保存します。ここではその接続先を RustFS に向け、スタックを起動してナレッジベースにドキュメントをアップロードし、バケット内にオブジェクトが保存されることを確認します。この手順は Infinity ドキュメントエンジンを使用する `infiniflow/ragflow:v1.0.0-rc3` で検証済みです。

Docker Compose が必要です。このデプロイはローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Upload["Knowledge base upload"] --> API["RAGFlow API :9380"]
	API -->|"documents"| RustFS["RustFS :9000"]
	API --> Doc["Infinity / Elasticsearch"]
```

テナントごとにテナント ID を名前とするバケットが割り当てられ、アップロードされた各ファイルはそのバケット内のオブジェクトとして保存されます。解析処理では、ソースドキュメントと同じ場所に成果物が書き込まれます。

## 1. スタックを RustFS 向けに設定する

RAGFlow をクローンし、`docker/.env` を編集します。Infinity ドキュメントエンジンを選択し、ストレージクライアントの接続先を RustFS に向けます。

```ini title="docker/.env"
DOC_ENGINE=infinity
MINIO_HOST=<your-rustfs-endpoint>
MINIO_USER=<your-access-key>
MINIO_PASSWORD=<your-secret-key>
```

`docker/service_conf.yaml.template` の `minio:` セクションはこれらの変数から生成されるため、同じフィールドで任意の S3 互換エンドポイントを扱えます。RAGFlow は最初のアップロード時にテナントごとのバケットを自動作成するため、事前作成は不要です。

:::note[RustFS コンテナにネットワークエイリアスを付ける]

Compose スタックは独自のブリッジネットワーク上で動作し、Docker はブリッジネットワーク間を分離するため、RustFS コンテナの `172.17.0.x` アドレスにはスタックから到達できません。RustFS にエイリアスを付けて Compose ネットワークへ接続し、そのエイリアスを `MINIO_HOST` に指定してください。

```bash
docker network connect --alias rustfs ragflow_ragflow <rustfs-container>
```

レジストリの制約で内蔵 MinIO イメージ（quay.io から取得）をプルできない場合は別のイメージに置き換えてください。`MINIO_HOST` に別の接続先が指定されていれば、スタックが内蔵 MinIO にアクセスすることはありません。

:::

## 2. スタックを起動する

```bash
cd ragflow/docker
docker compose -p ragflow up -d
```

API の起動を待ち、サーバーが読み込んだストレージ設定を確認します。

```bash
docker logs ragflow-cpu 2>&1 | grep "minio:"
```

```text
minio: {'user': '...', 'password': '...', 'host': 'rustfs:9000', 'bucket': '', 'prefix_path': ''}
```

`bucket` が空なのは想定どおりです。RAGFlow は最初のアップロード時にテナントごとのバケットを作成します。

## 3. ナレッジベースにドキュメントをアップロードする

ユーザーと API キーを作成し（`https://localhost:443` の Web UI またはユーザー API 経由）、HTTP API を呼び出します。

```bash
curl -s -X POST http://localhost:9380/api/v1/datasets \
  -H "Authorization: Bearer <your-api-key>" -H "Content-Type: application/json" \
  -d '{"name":"rustfs-kb"}'

curl -s -X POST "http://localhost:9380/api/v1/datasets/<dataset-id>/documents" \
  -H "Authorization: Bearer <your-api-key>" \
  -F "file=@rustfs-overview.txt"
```

```json
{"code":0,"data":[{"chunk_method":"naive","location":"rustfs-overview.txt","name":"rustfs-overview.txt","run":"UNSTART"}]}
```

オブジェクトが RustFS に保存されたことを確認します。テナント用バケットにはテナント ID がバケット名として使用されます。

```bash
aws s3 ls s3://<tenant-id>/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 16:02:41        204 rg-doc.txt
```

オブジェクトを読み戻し、アップロードしたファイルと比較します。

```bash
aws s3 cp s3://<tenant-id>/rg-doc.txt - \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

![RustFS Console 上の RAGFlow アップロードドキュメント](./images/rustfs-ragflow-docs.png)

## 4. 解析と検索

ドキュメント解析（`{"run":"parse"}` を指定した `PUT /api/v1/datasets/{id}/documents/{doc_id}`）は、RustFS に保存されたオブジェクトを読み取り、チャンクの成果物を同じ場所に書き込みます。解析を実行するには、RAGFlow 側で埋め込み（embedding）モデルを設定しておく必要があります。この手順はモデル構成に依存するものであり、ストレージには依存しません。

## 5. 停止またはリセット

バケット内のオブジェクトを残したままスタックを停止するには、次を実行します。

```bash
docker compose -p ragflow stop
```

テナントのデータを削除するには、次を実行します。

```bash
aws s3 rm s3://<tenant-id> --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### アップロードは成功するが RustFS にオブジェクトが表示されない

サーバーがまだ内蔵 MinIO と通信しています。起動ログの `minio:` 行を確認し、ホストが RustFS のエイリアスになっていない場合は、`.env` の変更がコンテナに反映されていません。`docker compose -p ragflow up -d --force-recreate ragflow-cpu` でコンテナを再作成してください。

### 起動ログに `tcp connect error: Connection timed out`

RustFS コンテナのアドレスに Compose ネットワークから到達できていません。手順 1 のとおり RustFS にエイリアスを付けて Compose ネットワークへ接続し、`MINIO_HOST` にはそのエイリアスを指定してください。

### `/api/v1` で `Authentication error: API key is invalid!`

`/api/v1` の SDK ルートは RAGFlow の API キー（Web UI で作成）を受け付けます。ログイン用のアクセストークンは使用できません。`/v1/*` ルートではログインセッションを使用します。

### 登録時またはログイン時にパスワードエラーが発生する

RAGFlow では、API へ送信する前に同梱の RSA 公開鍵でパスワードを暗号化する必要があります。Web UI ではこの暗号化が自動で行われるため、クライアント側で同じ暗号化を実装しない限り、アカウント作成には Web UI を使用してください。

## 次のステップ

- 大規模なデータ取り込みを行う前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [RAGFlow ドキュメント](https://ragflow.io/docs/dev/)を参照し、同じバケットでチャンクテンプレート、埋め込み（embedding）モデル、およびエージェントワークフローを構成します。
