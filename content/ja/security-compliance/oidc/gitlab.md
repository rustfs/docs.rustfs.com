---
title: "GitLab"
description: "GitLab を、RustFS Console のシングルサインオン用 OpenID Connect アイデンティティプロバイダーとして設定します。"
---

RustFS は、OpenID Connect（OIDC）の Authorization Code Flow を通じて **GitLab** と連携します。このページの例では、RustFS のデフォルトプロバイダー ID である `default` を使います。

## 要件

開始する前に、次を準備します。

- [インストール済みの GitLab インスタンス](https://about.gitlab.com/install/)と、その管理エリアへのアクセス。
- 信頼できるネットワークから HTTPS でアクセスできる Console。
- GitLab ユーザーに必要な権限だけを付与する RustFS ポリシー。

## 概要

ブラウザのログインの流れは次のとおりです。

1. RustFS は、Proof Key for Code Exchange（PKCE）の S256 チャレンジ付きで認可コードリクエストを送ります。
2. GitLab がユーザーを認証し、`code` と `state` を付けてブラウザを RustFS へリダイレクトします。
3. RustFS は、GitLab のトークンエンドポイントでコードを交換します。
4. RustFS は、ID トークンの署名、発行者、オーディエンス、有効期限、nonce を検証します。
5. RustFS は、設定されたローカルのアイデンティティとアクセス管理（IAM）ポリシーを割り当て、Console セッション用の一時認証情報を発行します。

GitLab がユーザーを認証し、RustFS のポリシーが S3 と管理操作を認可します。

例では次の値を使います。ホスト名とクライアントシークレットは、環境に合わせて置き換えます。

| 設定 | 例 |
| --- | --- |
| GitLab の発行者 | `https://gitlab.example.com` |
| GitLab のアプリケーション ID | `<gitlab-application-id>` |

## 設定

### GitLab の設定

#### OAuth アプリケーションを作成する

1. GitLab に管理者としてサインインします。
2. **Admin Area**（管理エリア）を開き、**Applications**（アプリケーション）を選択し、**New application**（新規アプリケーション）を選択します。
3. アプリケーション名として `RustFS OIDC` を入力します。
4. **Redirect URI** — Console の運用担当者から提供された HTTPS リダイレクト URI をそのまま使います。ユーザーのブラウザーから到達できることを確認し、ワイルドカードは使わないでください。
5. **Confidential**（機密）を有効にします。
6. ユーザーにアクセスの確認を求める場合は **Trusted** をオフのままにします。
7. `openid`、`profile`、`email` スコープを選択します。
8. アプリケーションを保存し、生成されたアプリケーション ID とシークレットをコピーします。

アプリケーション管理の詳細は、[GitLab の OAuth プロバイダーに関するドキュメント](https://docs.gitlab.com/integration/oauth_provider/)を参照してください。

### RustFS の設定

1. Console で **OIDC 設定** を開き、**プロバイダーを追加** を選択します。すでに `default` がある場合はその項目を選択します。環境変数で管理されるプロバイダーは読み取り専用です。
2. 新規の場合は **プロバイダー ID** に `default` を入力します。**表示名** を `GitLab` に設定し、**有効** をオンにします。
3. **設定 URL** にディスカバリー URL（例 `https://gitlab.example.com/.well-known/openid-configuration`）を入力します。GitLab で取得した **クライアント ID** と **クライアントシークレット** を入力し、**スコープ** を `openid,profile,email` に設定します。
4. **動的リダイレクト URI を使用** をオフにし、GitLab に登録した URI と完全に同じ値を **リダイレクト URI** に入力します。
5. **ロールポリシー** に、このプロバイダーを使う全員に適したポリシー名を入力します。ここで指定したポリシーは、このプロバイダー経由でサインインする全員に適用されます。
6. **検証** を選択します。ディスカバリーや証明書のエラーを解決し、**保存** を選択します。再起動を求められた場合は、ログインを試す前に RustFS を再起動します。

リバースプロキシまたはロードバランサーを使う場合は、コールバックのクエリ文字列を保持し、認可リクエストとコールバックリクエストを同じ RustFS ノードへルーティングします。処理中の OIDC `state` は、そのノードのローカルにあります。

## 確認

**OIDC 設定** で `default` が有効であり、発行者が `https://gitlab.example.com` と一致することを確認します。`rc` でもプロバイダーの設定を確認できます。

以下の例では、`--admin-endpoint` で管理用アドレスを指定した [`rc` のエイリアス](/operations/rc) `local` を使用します。

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Console ログインを試す

Console のログイン画面で **GitLab** を選択します。

![Login with GitLab の選択肢を示す RustFS Console のログインページ](./images/rustfs-console-gitlab-oidc.png)

一連の流れを確認します。

1. ブラウザが GitLab へリダイレクトされます。
2. ユーザーがサインインし、確認を求められたらアプリケーションを認可します。
3. GitLab が `code` と `state` を付けて RustFS のコールバック URL へリダイレクトします。
4. RustFS が ID トークンを検証し、Console セッションを作成します。
5. 設定した RustFS ポリシーで Console が開きます。

リダイレクト URI が一致しない場合は、GitLab の **Redirect URI** と Console の **リダイレクト URI** のスキーム、ホスト名、ポート、パスを確認します。

## 次のステップ

- GitLab ユーザーに割り当てるポリシーを選ぶ前に、[ユーザー、グループ、ポリシー](../iam/policies.md)を確認してください。
- [Console のアクセス設定](/administration/console)を確認し、アクセスを信頼できるネットワークに限定します。
