---
title: "SGLang"
description: "RustFS バケットからモデルの重みを直接ストリーミングし、SGLang で LLM 推論を提供します。"
---

このガイドでは、大規模言語モデルやマルチモーダルモデル向けのサービングフレームワークである [SGLang](https://github.com/sgl-project/sglang) を、モデルの重みの保存先として **RustFS** に接続します。モデルを RustFS バケットにアップロードして SGLang に `s3://` URI を指定すると、バケットから重みを直接ストリーミングしながら OpenAI 互換リクエストに応答できます。この手順は、CPU 専用ホスト上の `lmsysorg/sglang:v0.5.22-xeon`（SGLang 0.5.22、CPU エンジン）から RustFS バケット内の `Qwen/Qwen2.5-0.5B-Instruct` を配信する構成で検証済みです。

Docker と小型の Hugging Face モデルが必要です。このデプロイはローカルでの統合テスト用であり、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Upload["aws s3 cp"] -->|"weights"| RustFS["RustFS :9000"]
	RustFS -->|"s3:// runai streamer"| SGLang["SGLang :30000"]
	Client["OpenAI SDK / curl"] -->|"completions"| SGLang
```

`--model-path` がオブジェクトストレージ URI のとき、SGLang は自動的にロード形式を `runai_streamer` に切り替えます。メタデータファイル（`config.json`、トークナイザー）はローカルキャッシュに一度だけダウンロードされ、その後、重みテンソルはエンジンのロード中に遅延ストリーミングされます。バケットがモデルの唯一の保管先となるため、サービングホスト側にローカルのモデルストアを用意する必要はありません。

:::note[CPU イメージには S3 ストリーマーが含まれない]

`xeon` CPU イメージには `runai-model-streamer-s3` が含まれておらず、`s3://` のモデルパスでサーバーを起動すると `ImportError: S3 files module not found` で失敗します。サーバー起動前にコンテナ内へパッケージをインストールしてください。イメージ内の仮想環境は `uv` で管理されており、`pip` モジュールはありません。

:::

## 1. モデルを RustFS へアップロードする

接続プレースホルダーをすべて置き換えたうえで、Hugging Face からモデルファイルを取得してバケットへコピーします。

```bash
docker run --rm -v "$PWD/models:/models" --entrypoint python3 \
  lmsysorg/sglang:v0.5.22-xeon -c \
  'from huggingface_hub import snapshot_download; snapshot_download("Qwen/Qwen2.5-0.5B-Instruct", local_dir="/models/qwen2.5-0.5b-instruct")'

aws s3 cp models/qwen2.5-0.5b-instruct \
  s3://my-bucket/sglang-models/qwen2.5-0.5b-instruct --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000 \
  --acl private
```

以降のコマンド向けに認証情報をエクスポートします。

```bash
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
```

モデルごとに独立したプレフィックスを使えば、複数のモデルで同じバケットを共有できます。ストリーマーが読み取る重みファイルは `.safetensors` 形式のみです。

## 2. バケットを指して SGLang を起動する

CPU イメージを起動し、S3 ストリーマーパッケージをインストールしてから、バケット URI を指定してサーバーを起動します。

```bash
docker run -d --name sglang -p 30000:30000 \
  -e AWS_ACCESS_KEY_ID \
  -e AWS_SECRET_ACCESS_KEY \
  -e AWS_DEFAULT_REGION \
  -e AWS_ENDPOINT_URL=http://<your-rustfs-endpoint>:9000 \
  --entrypoint bash lmsysorg/sglang:v0.5.22-xeon -c \
  'uv pip install -q runai-model-streamer-s3 && \
   python3 -m sglang.launch_server \
     --model-path s3://my-bucket/sglang-models/qwen2.5-0.5b-instruct \
     --served-model-name qwen2.5-0.5b-instruct \
     --host 0.0.0.0 --port 30000 \
     --device cpu --trust-remote-code \
     --disable-overlap-schedule \
     --mem-fraction-static 0.45'
```

`AWS_ENDPOINT_URL` によりストリーマーの接続先が RustFS に設定され、カスタムエンドポイントへのリクエストにはパススタイルアクセスが使用されます。`--mem-fraction-static` は CPU バックエンドで KV キャッシュに割り当てるホストメモリの割合を指定します。空きメモリに余裕があるホストでは値を上げてください。次のコマンドで起動完了のログが出力されるまで待ちます。

```bash
docker logs -f sglang
```

```text
The server is fired up and ready to roll!
```

## 3. 推論を実行する

モデルが提供されていることを確認し、OpenAI 互換の補完リクエストを送信します。

```bash
curl -s http://localhost:30000/v1/models
```

```json
{"object":"list","data":[{"id":"qwen2.5-0.5b-instruct","object":"model","owned_by":"sglang","root":"qwen2.5-0.5b-instruct","max_model_len":32768}]}
```

```bash
curl -s http://localhost:30000/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen2.5-0.5b-instruct","prompt":"RustFS is","max_tokens":16,"temperature":0}'
```

```json
{"object":"text_completion","model":"qwen2.5-0.5b-instruct","choices":[{"index":0,"text":" a file system for the Linux kernel that is designed to be used in embedded systems","finish_reason":"length"}],"usage":{"prompt_tokens":4,"total_tokens":20,"completion_tokens":16}}
```

![RustFS Console に保存された SGLang のモデル重み](./images/rustfs-sglang-models.png)

## 4. 停止またはリセット

バケット内のオブジェクトを残したままデモ環境を削除するには、次を実行します。

```bash
docker rm -f sglang
```

保存したモデルを削除するには、次を実行します。

```bash
aws s3 rm s3://my-bucket/sglang-models --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### `ImportError: S3 files module not found`

RunAI ストリーマーの S3 バックエンドがインストールされていません。手順 2 のとおり、サーバー起動前にコンテナ内で `uv pip install runai-model-streamer-s3` を実行してください。

### `pip: command not found` または `No module named pip`

イメージ内の `/opt/.venv` は `uv` で作成されており、`pip` は含まれていません。`pip install` ではなく `uv pip install` を使用してください。

### `Loaded weights leave no GPU memory for the KV cache`

このホストでは、読み込んだ重みに対して `--mem-fraction-static` の値が小さすぎます。エラーメッセージに最小必要値が表示されるため、より大きい割合（16 GB メモリのホストで 0.5B モデルを動かす場合は `0.45` など）を指定してサーバーを再起動してください。

### リクエストが署名エラーやアクセスエラーで失敗する

サーバーコンテナで 4 つの環境変数すべて（`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_DEFAULT_REGION`、およびスキームを含む `AWS_ENDPOINT_URL`）が設定されていることを確認してください。

## 次のステップ

- 追加のサービング構成を採用する前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [SGLang ドキュメント](https://docs.sglang.io/)を参照し、同じバケットベースのモデルストア上でテンソル並列化、量子化、およびより大規模なモデルを利用する構成を確認します。
