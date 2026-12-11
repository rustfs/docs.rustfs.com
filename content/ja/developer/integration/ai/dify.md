---
title: "Dify"
description: "Dify のアップロードファイル、ナレッジベース文書、およびシステム状態を RustFS バケットに保存します。"
---

このガイドでは、オープンソースの LLM アプリケーションプラットフォームである [Dify](https://github.com/langgenius/dify) を、OpenDAL ストレージバックエンド経由で **RustFS** に接続します。ファイルストレージをローカルディスクから RustFS バケットへ切り替え、スタックを起動してナレッジベースにドキュメントをアップロードし、バケット内にオブジェクトが保存されることを確認します。この手順は Docker Compose 上の Dify `1.18.0` で検証済みです。

Docker Compose が必要です。このデプロイはローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Console["Console / API"] -->|"files/upload"| RustFS["RustFS :9000"]
	RustFS -->|"upload_files, secrets"| API["api / worker"]
```

Dify は、アップロードされたドキュメント、ナレッジベース用ファイル、およびブートストラップ用シークレット（`.dify_secret_key`、ワークスペース鍵）を、構成済みのストレージバックエンド経由で永続化します。バックエンドにバケットを指定すれば、これらのデータがコンテナのローカルディスク上に残ることはありません。

## 1. RustFS 向けにストレージを設定する

`docker/.env`（`.env.example` からコピー）で OpenDAL を S3 スキームに切り替えます。

```ini title="docker/.env"
STORAGE_TYPE=opendal
OPENDAL_SCHEME=s3
OPENDAL_S3_ENDPOINT=http://<your-rustfs-endpoint>:9000
OPENDAL_S3_BUCKET=dify
OPENDAL_S3_ACCESS_KEY_ID=<your-access-key>
OPENDAL_S3_SECRET_ACCESS_KEY=<your-secret-key>
OPENDAL_S3_REGION=us-east-1
OPENDAL_S3_ENABLE_PATH_STYLE=true
OPENDAL_S3_ROOT=/
```

スタック起動前にバケットを作成します。

```bash
aws s3 mb s3://dify --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::note[RustFS を Compose ネットワークに接続する]

Compose スタックは独自のブリッジネットワーク上で動作し、Docker はブリッジネットワーク間を分離するため、`http://172.17.0.2:9000` のようなエンドポイントへは `api` コンテナから接続できずタイムアウトします。RustFS コンテナにエイリアスを付けて Compose ネットワークへ接続し、エンドポイントのホスト名としてそのエイリアスを指定してください。

```bash
docker network connect --alias rustfs <compose-network> <rustfs-container>
```

`.env` を変更した後はスタックを再作成してください。`docker compose restart` では古い環境変数がそのまま引き継がれます。

:::

## 2. スタックを起動して初期化する

```bash
cd dify/docker
docker compose up -d
```

`api` のヘルスチェックが通るのを待ち、`http://localhost:80` の Web UI で管理者アカウントを作成します。Dify は直ちにブートストラップ状態をバケットへ書き込みます。

```bash
aws s3 ls s3://dify/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 14:31:00         65 .dify_secret_key
2026-11-01 14:33:06       1674 privkeys/<tenant-id>/private.pem
```

シークレットキーとワークスペース鍵は RustFS 上に保存されるため、コンテナ側に永続化すべき重要な状態は残りません。

## 3. ナレッジベースにドキュメントをアップロードする

Web UI でナレッジベースを作成し、ドキュメントをアップロードします。アップロードされたデータはバケットの `upload_files/<tenant-id>/` 配下に保存されます。

```bash
aws s3 ls s3://dify/upload_files/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 15:25:53        128 upload_files/<tenant-id>/0ae369a1-70ed-40e8-b3d9-0f12d0b7c699.txt
```

アップロードが完了すると直ちにオブジェクトが作成され、インデックス処理はバケット上のオブジェクトを対象に実行されます。

![RustFS Console に保存された Dify のアップロードデータ](./images/rustfs-dify-uploads.png)

## 4. 停止またはリセット

バケット内のオブジェクトを残したままスタックを停止・削除するには、次を実行します。

```bash
docker compose down
```

Dify のデータを削除するには、次を実行します。

```bash
aws s3 rm s3://dify --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::warning[リセット時はバインドマウントも削除する]

Dify の Compose ファイルはデータベースとストレージを `docker/volumes/` 配下にバインドマウントします。`docker compose down -v` ではバインドマウントは削除されないため、完全に初期化したい場合は `docker/volumes/` を明示的に削除してください。削除しないと、以前の管理者アカウントや暗号化状態が残ります。

:::

## トラブルシューティング

### 起動ログでバケット接続時に `tcp connect error: Connection timed out` が発生する

Docker ブリッジ間のネットワーク分離により、スタックから RustFS のアドレスに到達できていません。手順 1 のとおり、RustFS にエイリアスを付けて Compose ネットワークへ接続してください。

### ログインが `Invalid encrypted data` で失敗する

管理者のパスワードフィールドはフロントエンド側で Base64 エンコードされるため、Console API に平文のまま送信すると失敗します。アカウントやパスワードの操作には Web UI を使用するか、フロントエンドと同じ方式でフィールドをエンコードしてください。

### ドキュメント作成時に `Default model not found for text-embedding` が発生する

`high-quality` インデックスモードには、Dify 側で埋め込み（embedding）モデルプロバイダーを構成しておく必要があります。ストレージ連携のみを検証する場合は `economy` インデックスを使用するか、先にモデルプロバイダーを設定してください。

### アップロードがローカルディスクに保存され続ける

`api` と `worker` コンテナが `.env` 変更前の古い設定のまま稼働しています。`docker compose up -d --force-recreate` でスタック全体を再作成し、全サービスに新しいストレージ設定を反映してください。

## 次のステップ

- 大規模なナレッジベースを運用する前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [Dify 環境変数リファレンス](https://docs.dify.ai/en/self-host/deploy/configuration/environments)を参照し、プラグインデーモン固有の S3 設定や同じバケットでのマルチパート調整を構成します。
