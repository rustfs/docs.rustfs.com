---
title: "Helm"
description: "helm-s3 プラグインを使用して、RustFS バケット上にプライベートな Helm チャートリポジトリを構築します。"
---

このガイドでは、Kubernetes 向けの CNCF パッケージマネージャーである [Helm](https://github.com/helm/helm) を [helm-s3](https://github.com/hypnoglow/helm-s3) プラグイン経由で **RustFS** に接続し、RustFS バケットをプライベートなチャートリポジトリとして構成します。バケット内でリポジトリを初期化してパッケージ化したチャートをプッシュしたあと、そのリポジトリを Helm に登録してチャートを取得します。この手順は、RustFS バケットに対して `alpine/helm:3.16.4` と helm-s3 `v0.17.2` で検証済みです。

Docker が必要です。このデプロイはローカルでの統合テストを目的としており、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Dev["helm package"] -->|"helm s3 push"| Repo["s3://my-bucket/charts"]
	Repo -->|"index.yaml"| Helm["helm repo add"]
	Helm -->|"helm pull / install"| K8s["cluster"]
```

バケットのプレフィックスには `index.yaml` と、チャートのバージョンごとに 1 つの `.tgz` が格納されます。Helm はプラグイン経由で読み書きするため、RustFS に到達できる場所ならどこからでもこのリポジトリを利用できます。

## 1. プラグインをインストールしてリポジトリを初期化する

`alpine/helm` イメージには `git` が含まれていないため、リポジトリ URL ではなくリリースアーカイブからプラグインをインストールします。

```bash
cd /tmp
wget -q https://github.com/hypnoglow/helm-s3/releases/download/v0.17.2/helm-s3_0.17.2_linux_amd64.tar.gz
mkdir -p helm-s3 && tar -xzf helm-s3_0.17.2_linux_amd64.tar.gz -C helm-s3
helm plugin install helm-s3
```

プラグイン固有の環境変数で接続先に RustFS を指定し、リポジトリのプレフィックスを初期化します。

```bash
export AWS_ENDPOINT=<your-rustfs-endpoint>:9000
export AWS_DISABLE_SSL=true
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1

helm s3 init s3://my-bucket/charts
```

```text
Initialized empty repository at s3://my-bucket/charts
```

:::note[helm-s3 は AWS_ENDPOINT_URL ではなく AWS_ENDPOINT を使用します]

このプラグインは、`AWS_ENDPOINT`（スキームなしのホストとポート）と平文 HTTP 用の `AWS_DISABLE_SSL=true` からリクエスト URL を組み立てます。標準の `AWS_ENDPOINT_URL` 環境変数は認識されず、SDK デフォルトの仮想ホスト形式でのリクエストとなるため、RustFS に対して `403 Forbidden` で失敗します。

:::

## 2. チャートをプッシュする

最初のプッシュの前にリポジトリを登録します。プラグインは Helm のリポジトリ設定ファイルを読み込むため、ファイルが存在しないとエラーになります。

```bash
helm repo add rustfs-charts s3://my-bucket/charts
```

デモ用チャートを作成してパッケージ化し、プッシュします。`helm s3 push` には `s3://` URI ではなく **リポジトリ名** を指定します。

```bash
helm create demo
helm package demo
helm s3 push ./demo-0.1.0.tgz rustfs-charts
```

```text
Successfully uploaded the chart to the repository.
```

## 3. バケットからインストールまたは取得する

リポジトリのインデックスを更新し、チャートが検索できることを確認します。

```bash
helm repo update
helm search repo rustfs-charts/demo
```

```text
NAME              	CHART VERSION	APP VERSION	DESCRIPTION
rustfs-charts/demo	0.1.0        	1.16.0     	A Helm chart for Kubernetes
```

RustFS からチャートを取得します。

```bash
helm pull rustfs-charts/demo --destination ./pullback
tar -tzf ./pullback/demo-0.1.0.tgz | head -2
```

```text
demo/Chart.yaml
demo/values.yaml
```

![RustFS Console 上の Helm チャートリポジトリのオブジェクト](./images/rustfs-helm-charts.png)

## 4. 停止またはリセットする

チャートは通常のバケット内オブジェクトとして保存されているため、プレフィックスごと削除するだけでクリーンアップできます。

```bash
aws s3 rm s3://my-bucket/charts --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### `helm s3 init` で `head s3 object: Forbidden`

プラグインが仮想ホスト形式でアクセスしています。`AWS_ENDPOINT` と `AWS_DISABLE_SSL` が未設定のため、手順 1 のとおり正確にエクスポートします。

### `check if index exists in the storage` が git エラーで失敗する

イメージに `git` が含まれていないため、`helm plugin install <git-url>` でクローンできません。手順 1 のようにリリースアーカイブからインストールします。

### `The index file already exists under the provided URI`

リポジトリのプレフィックスはすでに初期化されています。`helm s3 init --ignore-if-exists s3://my-bucket/charts` を再実行するか、`--force` を指定してインデックスを置き換えます。

### プッシュ時に `repo with name s3://... not found`

`helm s3 push` には、`helm repo add` で登録したリポジトリ名を指定する必要があります。`helm s3 push ./demo-0.1.0.tgz rustfs-charts` を実行します。

### プッシュ時に `couldn't load repositories file`

この環境にはまだ Helm の `repositories.yaml` が作成されていません。プッシュ前に `helm repo add rustfs-charts s3://my-bucket/charts` を実行します。

## 次のステップ

- 多数のチャートバージョンを含む大規模なリポジトリをホストする前に、[S3 互換性ノート](/administration/protocols/s3)を確認します。
- 本番環境向けの専用認証情報は、[アクセスキー管理](/security-compliance/iam/access-token)で作成します。
- 同じバケットでのリポジトリ再インデックス、チャート削除、CI 連携の方法は、[helm-s3 ドキュメント](https://github.com/hypnoglow/helm-s3)を参照してください。
