---
title: "Automatio"
description: "Automatio のエージェントに 1 つの RustFS バケットへのアクセスを許可し、オブジェクトのアップロード、一覧表示、読み取り、削除を行えるようにします。"
---

[Automatio](https://automatio.ai) は、自動化、コーディング、調査のためのホスト型 AI エージェントで、チャットで操作します。このガイドでは、1 つのバケットだけを使える専用の RustFS ユーザーをエージェントに割り当てます。エージェントは結果をそのバケットに保存し、バケット内のオブジェクトを扱えるようになります。ポリシーとユーザーを作成し、認証情報を Automatio に保存してから、最初のタスクを実行します。この手順は RustFS `1.1.0` と `boto3` `1.45.11` で検証済みです。

稼働中の RustFS サーバー、その Console へのアクセス、`my-bucket` という名前のバケット、および Automatio アカウントが必要です。Automatio は無料で始められ、エージェントの作業にはクレジットを使用します。

## アーキテクチャ

```mermaid
flowchart LR
	Chat["Automatio chat"] --> Project["Project<br>boto3"]
	Project -->|"S3 API over HTTPS"| RustFS["RustFS :9000"]
```

エージェントはプロジェクトの中で作業します。プロジェクトは、Automatio のクラウド上にある専用の小さな Linux コンピューターです。エージェントはそこで標準的な S3 クライアントを実行します。Automatio には組み込みの RustFS コネクターはなく、バックアップサービスや同期サービスでもありません。

:::warning[S3 API はインターネットから到達可能である必要があります]

プロジェクトから `http://localhost:9000` やプライベートネットワークには接続できません。[Caddy の背後に配置する](/developer/integration/reverse-proxy/caddy)などして S3 API を HTTPS で公開し、Console は信頼できるネットワーク内に置きます。`Host` ヘッダーとリクエストパスはリクエスト署名に含まれるため、プロキシはどちらも変更せずに転送する必要があります。

:::

## 1. 1 つのバケット用のポリシーを作成する

RustFS Console で **Policies**（ポリシー）を開き、**New Policy** を選択します。**Policy Name** に `automatio-my-bucket` と入力し、次のドキュメントを **Policy** に貼り付けて、**Save** を選択します。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": ["arn:aws:s3:::my-bucket"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::my-bucket/*"]
    }
  ]
}
```

エージェントに読み取りだけを許可する場合は、`s3:PutObject` と `s3:DeleteObject` を省きます。

## 2. エージェント用のユーザーを作成する

**Users**（ユーザー）を開き、**Add User** を選択します。**User Name** に `automatio-agent`、**Password** に長いランダムな値を入力し、**Policy** で `automatio-my-bucket` を選んでから **Submit** を選択します。

ユーザー名がアクセスキー、パスワードがシークレットキーになります。ルート認証情報をエージェントに渡さないでください。

## 3. 認証情報を Automatio に保存する

1. Automatio で **Integrations** を開き、**API Keys** タブを選択します。
2. **Add API Key** を選択し、名前を `RUSTFS_AGENT_ACCESS_KEY` として、ユーザー名を貼り付けます。
3. もう一度 **Add API Key** を選択し、名前を `RUSTFS_AGENT_SECRET_KEY` として、パスワードを貼り付けます。

チャットの内容はすべて保存されるため、認証情報をチャットに貼り付けないでください。

## 4. 最初のタスクを実行する

新しいチャットを開始し、エンドポイントを自分のものに置き換えて次のメッセージを送信します。

```text
Make a small text file named hello.txt with three lines, upload it to my RustFS bucket
my-bucket (S3 endpoint https://<your-s3-hostname>, region us-east-1, path-style addressing),
list the bucket, then read the file back and show me its text. My keys are saved as
RUSTFS_AGENT_ACCESS_KEY and RUSTFS_AGENT_SECRET_KEY.
```

エージェントがプロジェクトを作成し、2 つのキーを求めます。

1. プロジェクトパネルで **Project** を開き、**Environment variables** を選択します。
2. `RUSTFS_AGENT_ACCESS_KEY` と `RUSTFS_AGENT_SECRET_KEY` を選び、**Save** を選択します。
3. **Restart now** を選択します。
4. チャットに `go on` と入力します。

エージェントがファイルをアップロードし、バケットを一覧表示して、読み戻したテキストを表示します。このバケットを使う次のタスクも、同じチャットで続けます。

:::warning[認証情報を読み取れるユーザー]

プロジェクトに招待したすべてのユーザーは、その中の認証情報を読み取れます。オブジェクトの削除を依頼すると、エージェントは個別の確認なしに削除します。

:::

## 5. オブジェクトを確認する

自分の S3 クライアントでバケットを一覧表示します。

```bash
aws s3 ls s3://my-bucket/ --endpoint-url https://<your-s3-hostname>
```

オブジェクトを削除するには、チャットに `Delete hello.txt from the bucket and list it again.` と入力します。

## トラブルシューティング

### エージェントがキーが見つからないと報告する

プロジェクトは起動時に環境変数を読み込みます。**Environment variables** で両方のキーが選択されていることを確認し、**Restart now** を選択してから `go on` と入力します。

### リクエストが `AccessDenied` で失敗する

このポリシーの対象は `my-bucket` だけです。バケットの作成や削除、および他のバケットへのリクエストはすべて拒否されます。ポリシーとメッセージのバケット名を確認します。

## 次のステップ

- エージェントを特定のプレフィックスに制限する方法や削除を禁止する方法は、[ユーザー、グループ、ポリシー](/security-compliance/iam/policies)を参照してください。
- アクセスを取り消すには、Console の **Users** でユーザーを削除し、Automatio に保存した 2 つのキーも削除します。オブジェクトはバケットに残ります。
- エージェントのその他の機能については、[Automatio のドキュメント](https://automatio.ai/docs)を参照してください。
