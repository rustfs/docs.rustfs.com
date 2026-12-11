---
title: "agentgateway"
description: "AI ゲートウェイ agentgateway を介して、RustFS のストレージ操作をリモート MCP ツールとして公開します。"
---

[agentgateway](https://github.com/agentgateway/agentgateway) は MCP、A2A、LLM トラフィック向けの AI ネイティブプロキシです。内蔵の MCP ゲートウェイにより複数の MCP サーバーをフェデレーションし、認証、ポリシー、OpenTelemetry オブザーバビリティを備えた状態でネットワーク経由で公開できます。[RustFS は独自の MCP サーバー](https://github.com/rustfs/mcp)を提供しており、ストレージ操作をツールとして公開していますが、対応するトランスポートは stdio のみです。ローカルのサブプロセスとしては利用できますが、リモートからはアクセスできません。このガイドでは両者を連携させます。agentgateway が RustFS MCP サーバーを stdio ターゲットとして起動し、リモート MCP エンドポイントとして提供することで、任意の MCP クライアントからゲートウェイ経由で RustFS ストレージを操作できるようになります。この手順は agentgateway `1.7.0`、`rustfs/mcp` サーバー、RustFS `1.0.6` で検証済みです。

ゲートウェイホスト上の Docker と、到達可能な RustFS サーバーが必要です。

## アーキテクチャ

```mermaid
flowchart LR
	Client["MCP client<br>IDE / agent / inspector"] -->|"MCP over HTTP"| AGW["agentgateway :3000"]
	AGW -->|"stdio subprocess"| MCP["rustfs-mcp"]
	MCP -->|"S3 API"| RustFS["RustFS :9000"]
```

ゲートウェイは `rustfs-mcp` を子プロセスとして起動し、その stdio トランスポートとポート 3000 の MCP Streamable HTTP リスナーの間を変換します。ストレージ操作はゲートウェイを経由するため、ゲートウェイのポリシー・レート制限・テレメトリーがオブジェクトストレージのツール呼び出しにも適用されます。

:::note[stdio サーバーにゲートウェイが必要な理由]

stdio の MCP サーバーは、起動元のマシンからしかアクセスできません。agentgateway は不足しているネットワークトランスポート層を補完します。リモートクライアントは HTTP で接続でき、S3 の認証情報はゲートウェイホスト上のみに保持されます。

:::

## 1. RustFS MCP サーバーイメージをビルドする

MCP サーバーは別のリポジトリで管理されています。ソースからイメージをビルドします。

```bash
git clone https://github.com/rustfs/mcp.git rustfs-mcp
docker build -t rustfs/rustfs-mcp:latest rustfs-mcp
```

ビルドされたイメージは stdio で MCP サーバーを実行し、標準の `AWS_*` 環境変数で設定された任意の S3 互換エンドポイントと通信します。

## 2. agentgateway を設定する

ゲートウェイの設定ファイルを作成します。この設定では、MCP イメージをサブプロセスとして起動し、ボリュームマウントでアップロードツール用のホストディレクトリを公開しつつ、Docker ブリッジのゲートウェイアドレス経由で RustFS エンドポイントに接続します。

```yaml title="config.yaml"
mcp:
  port: 3000
  targets:
  - name: rustfs
    stdio:
      cmd: docker
      args:
      - run
      - --rm
      - -i
      - -v
      - /data/agentgateway/demo:/demo
      - -e
      - AWS_ACCESS_KEY_ID=<your-access-key>
      - -e
      - AWS_SECRET_ACCESS_KEY=<your-secret-key>
      - -e
      - AWS_REGION=us-east-1
      - -e
      - AWS_ENDPOINT_URL=http://172.17.0.1:9000
      - rustfs/rustfs-mcp:latest
```

:::note[MCP コンテナからのエンドポイントアドレス指定]

MCP サーバーはコンテナ内で動作するため、RustFS ホスト上の `127.0.0.1:9000` には到達できません。Docker ブリッジゲートウェイアドレス `172.17.0.1:9000`（または共有ネットワークエイリアス）を使用してください。RustFS もカスタムブリッジネットワーク上の Docker コンテナとして動作している場合、Docker はブリッジネットワーク間を分離します。両方のコンテナを同じネットワークに接続し、コンテナ名で接続先を指定してください。

:::

設定内容を渡してゲートウェイを起動します。

```bash
agentgateway -c "$(cat config.yaml)"
```

ログに各リスナーが出力されます。ポート 3000 の MCP リスナー、`http://localhost:15000/ui` の管理 UI、ポート 15020 の統計（stats）エンドポイントが起動します。

![ポート 3000 で構成済み MCP サーバーを 1 つ表示する agentgateway UI のホーム](./images/agentgateway-ui.png)

## 3. ゲートウェイ経由で RustFS ツールを呼び出す

MCP インスペクターを使用すると、ゲートウェイの動作を手動で検証できます。

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --method tools/list
```

```json
"tools": ["create_bucket", "delete_bucket", "get_object", "list_buckets", "list_objects", "upload_file"]
```

ゲートウェイ経由でバケットを作成し、ファイルをアップロードします。

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name create_bucket \
  --tool-arg bucket_name=agw-demo

npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name upload_file \
  --tool-arg local_file_path=/demo/hello.txt \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt
```

```text
✅ **File uploaded successfully!**
```

:::note[アップロードパスは MCP サーバー側]

`upload_file` は MCP サーバーを実行しているプロセスのファイルシステム（つまりコンテナ内）から `local_file_path` を読み取ります。手順 2 のボリュームマウント `-v /data/agentgateway/demo:/demo` によりホストディレクトリがコンテナ内の `/demo` として公開されるため、ツールからファイルへアクセスできます。

:::

## 4. RustFS 内のオブジェクトを確認する

ゲートウェイ経由で書き込まれたオブジェクトは、通常の S3 書き込みと同様にバケットへ保存されます。接続プレースホルダーをすべて置き換えたうえで、S3 API から確認します。

```bash
aws s3api list-objects --bucket agw-demo \
  --endpoint-url http://localhost:9000
```

```json
{
    "Contents": [
        {
            "Key": "hello.txt",
            "Size": 39,
            "StorageClass": "STANDARD"
        }
    ]
}
```

最後にゲートウェイ経由でオブジェクトを読み戻し、往復動作を確認します。

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name get_object \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt --tool-arg mode=read
```

    Content: hello from rustfs-mcp via agentgateway

![agentgateway 経由でアップロードされた hello.txt オブジェクトを示す RustFS Console](./images/rustfs-agentgateway-bucket.png)

## 検証結果

| 確認項目 | 期待される結果 |
| --- | --- |
| ゲートウェイ経由の MCP ハンドシェイク | `serverInfo.name` が `rustfs-mcp-server`、プロトコル `2025-03-26` を報告する |
| `tools/list` | 6 つのストレージツールすべてがフェデレーションされる（`create_bucket`、`delete_bucket`、`get_object`、`list_buckets`、`list_objects`、`upload_file`） |
| ゲートウェイ経由の `create_bucket` | RustFS 上にバケットが作成される |
| ゲートウェイ経由の `upload_file` | オブジェクトがバケットに保存され、Console と S3 API の両方から確認できる |
| ゲートウェイ経由の `get_object` | 内容がアップロードしたファイルとバイト単位で一致する |
| ゲートウェイ管理 UI | 構成済みの MCP サーバーとポートが表示される |

## トラブルシューティング

### `Error: invalid config: invalid type: string "config.yaml"`

設定パラメーターにはファイルパスではなく設定内容そのものを渡す必要があります。`agentgateway -c "$(cat config.yaml)"` のようにファイルの中身を渡してください。

### MCP ツールがタイムアウトしたり接続エラーを報告したりする

MCP コンテナから RustFS のアドレスに到達できていません。コンテナ内の `127.0.0.1:9000` はコンテナ自身を指します。手順 2 のとおり、`172.17.0.1:9000`（Docker ブリッジゲートウェイ）または共有ネットワークエイリアスを使用してください。

### `upload_file` でローカルファイルが見つからず失敗する

パスは MCP サーバーコンテナ内で解決されます。手順 2 のとおり、`-v` でホストディレクトリをコンテナにマウントし、マウント後のパスを指定してください。

### `GET /mcp` が `406 Not Acceptable` を返す

これは仕様どおりの動作です。Streamable HTTP エンドポイントは `Accept: application/json, text/event-stream` ヘッダー付きの `POST` のみを受け付けます。ブラウザではなくインスペクターなどの MCP クライアントを使用してください。

## 次のステップ

- ツール一式の全体像については、[RustFS MCP サーバー](/developer/mcp)のリファレンスを確認します。
- ゲートウェイのアイデンティティ用に、[アクセスキー管理](/security-compliance/iam/access-token)で専用の認証情報を作成します。
- [agentgateway ドキュメント](https://agentgateway.dev/docs/)を参照し、同じゲートウェイで認証ポリシー、レート制限、OpenTelemetry を構成します。
