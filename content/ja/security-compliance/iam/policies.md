---
title: "ユーザー、グループ、ポリシー"
description: "RustFS の IAM ユーザーとグループの管理、ポリシードキュメントの JSON 形式、条件演算子、組み込みポリシーを説明します。"
---

このページでは、日常的な IAM 管理として、ユーザーとグループの作成、ポリシーの割り当て、カスタムポリシードキュメントの記述を説明します。

## 要件

対象のユーザー、グループ、ポリシーを管理できるアカウントでサインインします。各操作に必要な権限だけを付与してください。

RustFS ホスト上で [`rc`](/operations/rc) を使ってローカルのエイリアスを作成し、プロンプトに従って認証情報を入力します。リモートから接続する場合は環境に合わせて両方のアドレスを HTTPS に変更し、管理ポートへのアクセスを信頼できるネットワークに限定してください。

```bash
rc alias set local http://localhost:9000 --admin-endpoint http://localhost:9001
```

## ユーザーの管理

Console の **ユーザー** でユーザーを作成したり、既存ユーザーの状態を変更したりできます。以下の `alice` を実際のユーザー名に置き換えて、一覧とアカウントの詳細を確認します。

```bash
rc admin user ls local
rc admin user info local alice
```

:::note

ユーザー名（アクセスキー）に空白を含めることはできず、ルートアクセスキーと同じ値にもできません。ユーザー作成時にはシークレットキーが必要です。

:::

## グループの管理

Console の **グループ** でグループを作成し、メンバーを選択します。グループのポリシーは全メンバーに適用されます。ルートアカウントと STS の一時的な ID は追加できません。グループを削除する前に、全メンバーを削除します。

```bash
rc admin group ls local
rc admin group info local developers
```

## ポリシーの割り当て

割り当てる前にポリシーの内容を確認します。以下の例では `alice` に `readonly` を追加し、割り当て結果を表示します。グループに付与する場合は `--user alice` を `--group developers` に置き換えます。

```bash
rc admin policy info local readonly
rc admin policy attach local readonly --user alice
rc admin policy entities local
```

## ポリシードキュメントの管理

Console の **ポリシー** でポリシーを確認したり、JSON 文書から作成したりできます。保存する前に以下の例のアクションとリソースを確認します。次のコマンドで一覧とローカルファイルの読み込み方法を確認できます。

```bash
rc admin policy ls local
rc admin policy create --help
```

## ポリシードキュメントの形式 [#policy-document-format]

ポリシードキュメントは、`Version` と `Statement` フィールドを持つ JSON オブジェクトです。受け付ける `Version` の値は `2012-10-17` だけです。

各ステートメントで使えるフィールドは次のとおりです。

| フィールド | 必須 | 説明 |
| --- | --- | --- |
| `Sid` | いいえ | ステートメントの識別子です。 |
| `Effect` | はい | `Allow` または `Deny` です。 |
| `Action` | はい（または `NotAction`） | アクション名です。ワイルドカードを使えます（例: `s3:Get*`）。 |
| `NotAction` | いいえ | 列挙したアクション以外のすべてに一致します。 |
| `Resource` | S3 アクションでははい（または `NotResource`） | `arn:aws:s3:::bucket` または `arn:aws:s3:::bucket/prefix/*` の形式の ARN です。 |
| `NotResource` | いいえ | 列挙したリソース以外のすべてに一致します。 |
| `Condition` | いいえ | コンテキスト値をキーとする条件演算子です。 |

アクション名には名前空間があります。オブジェクトとバケットの操作は `s3:*`（例: `s3:GetObject`、`s3:PutObject`、`s3:DeleteObject`、`s3:ListBucket`、`s3:GetBucketLocation`、`s3:ListAllMyBuckets`）、管理操作は `admin:*`、STS は `sts:AssumeRole`、キー管理は `kms:*` です。

対応する条件演算子には、次が含まれます。`StringEquals`、`StringNotEquals`、`StringEqualsIgnoreCase`、`StringNotEqualsIgnoreCase`、`StringLike`、`StringNotLike`、`ArnEquals`、`ArnNotEquals`、`ArnLike`、`ArnNotLike`、`BinaryEquals`、`IpAddress`、`NotIpAddress`、`Null`、`Bool`、`NumericEquals`、`NumericNotEquals`、`NumericLessThan`、`NumericLessThanEquals`、`NumericGreaterThan`、`NumericGreaterThanEquals`、`DateEquals`、`DateNotEquals`、`DateLessThan`、`DateLessThanEquals`、`DateGreaterThan`、`DateGreaterThanEquals`。任意の演算子には `IfExists` を付けられます（参照するコンテキストキーが存在しない場合、その条件は成立します）。

### 例: 1 つのバケットへの読み取り専用アクセス

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::reports"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::reports/*"]
    }
  ]
}
```

### 例: プレフィックスに制限した読み書き

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": ["arn:aws:s3:::app-data"],
      "Condition": {
        "StringLike": {
          "s3:prefix": ["tenant-42/*"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": ["arn:aws:s3:::app-data/tenant-42/*"]
    }
  ]
}
```

### 例: 削除のみ拒否するフルアクセス

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:*"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    },
    {
      "Effect": "Deny",
      "Action": ["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:DeleteBucket"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    }
  ]
}
```

:::note

明示的な `Deny` は常に `Allow` より優先されるため、`s3:*` が削除操作に一致しても、削除については 2 つ目のステートメントが適用されます。[評価の意味](./index.md#policy-evaluation-semantics)を参照してください。

:::

## 組み込みポリシー

RustFS には、事前に作成しなくても割り当てられる 5 つの組み込みポリシーがあります。

| ポリシー | 付与内容 |
| --- | --- |
| `readwrite` | すべてのリソースに対するすべての S3 アクション（`s3:*`）と、`sts:AssumeRole`。 |
| `readonly` | すべてのリソースに対する `s3:GetBucketLocation`、`s3:GetObject`、`s3:GetBucketQuota` と、`sts:AssumeRole`。 |
| `writeonly` | すべてのリソースに対する `s3:PutObject` と、`sts:AssumeRole`。 |
| `diagnostics` | 診断用の管理アクション（`admin:Profiling`、`admin:ServerTrace`、`admin:ConsoleLog`、`admin:ServerInfo`、`admin:TopLocksInfo`、`admin:OBDInfo`、`admin:Prometheus`、`admin:BandwidthMonitor`）と、`sts:AssumeRole`。 |
| `consoleAdmin` | すべての管理アクション（`admin:*`）、すべての KMS アクション（`kms:*`）、すべての S3 アクション（`s3:*`）と、`sts:AssumeRole`。 |

:::warning

組み込みの `readonly` ポリシーには、`s3:ListBucket` と `s3:ListAllMyBuckets` は含まれません。このポリシーの `s3:GetBucketLocation` 権限により RustFS でバケット名を確認でき、`s3:GetObject` 権限により既知のオブジェクトキーを指定してオブジェクトを取得できます。バケット内のオブジェクトを一覧表示するには、そのバケットに対する `s3:ListBucket` 権限を付与するカスタムポリシーを追加します。

:::
