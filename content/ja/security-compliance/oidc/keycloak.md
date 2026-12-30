---
title: "Keycloak"
description: "Keycloak を、RustFS Console のシングルサインオン用 OpenID Connect アイデンティティプロバイダーとして設定します。"
---

RustFS は、OpenID Connect（OIDC）の Authorization Code Flow を通じて **Keycloak** と連携します。このページの例では、RustFS のデフォルトプロバイダー ID である `default` を使います。

## 概要

ブラウザのログインの流れは次のとおりです。

1. RustFS は、Proof Key for Code Exchange（PKCE）の S256 チャレンジ付きで認可コードリクエストを送ります。
2. Keycloak がユーザーを認証し、`code` と `state` を付けてブラウザを RustFS へリダイレクトします。
3. RustFS は、Keycloak のトークンエンドポイントでコードを交換します。
4. RustFS は、ID トークンの署名、発行者、オーディエンス、有効期限、nonce を検証します。
5. RustFS は、ID トークンのクレーム値をローカルのアイデンティティとアクセス管理（IAM）ポリシーに対応付け、Console セッション用の一時認証情報を発行します。

Keycloak がユーザーを認証し、RustFS のポリシーが S3 と管理操作を認可します。RustFS は、オブジェクトや Console の認可に Keycloak Authorization Services を使いません。

例では次の値を使います。ホスト名とクライアントシークレットは、環境に合わせて置き換えてください。

| 設定 | 例 |
| --- | --- |
| Keycloak のレルム | `rustfs` |
| Keycloak の発行者 | `https://keycloak.example.com/realms/rustfs` |
| Keycloak のクライアント ID | `rustfs-console` |

## 設定

### Keycloak の設定

#### レルムとクライアントを作成する

1. Keycloak の Admin Console を開き、`rustfs` レルムを作成または選択します。
2. **Clients** を開き、クライアント ID `rustfs-console` の OpenID Connect クライアントを作成します。
3. **Client authentication** と **Standard flow** を有効にします。
4. **Implicit flow**、**Direct access grants**、**Service accounts roles** など、使わないフローを無効にします。
5. **Valid redirect URIs** — Console の運用担当者から提供された HTTPS リダイレクト URI をそのまま使います。ユーザーのブラウザーから到達できることを確認し、ワイルドカードは使わないでください。
6. **Web origins** に信頼できる Console のオリジン（スキーム、ホスト、ポートのみ）を設定します。
7. **Proof Key for Code Exchange Code Challenge Method** を `S256` に設定します。
8. クライアントを保存し、**Credentials** からシークレットをコピーします。

RustFS は、トークンリクエストの本文でクライアントシークレットを送ります。`client_secret_post` を無効にする Keycloak のクライアントポリシーは適用しないでください。

#### Keycloak のグループを RustFS のポリシーに対応付ける

RustFS は、ID トークンの `groups` クレームの値を RustFS のポリシー名に対応付けます。ユーザーに必要なポリシーと一致する Keycloak グループ（`consoleAdmin`、`readwrite`、`readonly` など）を作成し、ユーザーをそれらのグループに割り当てます。

専用のクライアントスコープに **Group Membership** マッパーを追加し、`rustfs-console` に割り当てます。

| マッパーのフィールド | 値 |
| --- | --- |
| Name | `rustfs-groups` |
| Token Claim Name | `groups` |
| Full group path | Off |
| Add to ID token | On |
| Add to access token | On |
| Add to userinfo | On |
| Multivalued | On |

**Full group path** は無効のままにします。`/consoleAdmin` のような値は、RustFS のポリシー名 `consoleAdmin` と一致しません。

:::note[Keycloak のロールを使う場合]

グループの代わりにレルムロールまたはクライアントロールを使う場合は、フラットなトップレベルの `roles` 配列を出力するロールマッパーを追加します。RustFS は、Keycloak のネストした `realm_access.roles` クレームを解析しません。

:::

### RustFS の設定

1. Console で **OIDC 設定** を開き、**プロバイダーを追加** を選択します。すでに `default` がある場合はその項目を選択します。環境変数で管理されるプロバイダーは読み取り専用です。
2. 新規の場合は **プロバイダー ID** に `default` を入力します。**表示名** を `Keycloak` に設定し、**有効** をオンにします。
3. **設定 URL** にディスカバリー URL（例 `https://keycloak.example.com/realms/rustfs/.well-known/openid-configuration`）を入力します。Keycloak で取得した **クライアント ID** と **クライアントシークレット** を入力し、**スコープ** を `openid,profile,email` に設定します。
4. **動的リダイレクト URI を使用** をオフにし、Keycloak に登録した URI と完全に同じ値を **リダイレクト URI** に入力します。
5. 上のマッパーに合わせて **グループクレーム** を `groups` に設定します。ロールを使う場合は **ロールクレーム** を `roles` に設定します。個別に権限を割り当てる場合、**ロールポリシー** は空欄にします。
6. **検証** を選択します。ディスカバリーや証明書のエラーを解決し、**保存** を選択します。再起動を求められた場合は、ログインを試す前に RustFS を再起動します。

:::note[プライベートネットワーク上の Keycloak]

Keycloak の名前解決結果がプライベート IP アドレスまたはループバック IP アドレスの場合は、RustFS サービスの環境変数 `RUSTFS_OUTBOUND_ALLOW_ORIGINS` にそのオリジンを追加します。たとえば、ポート `8080` を使用する Docker サービス `kc` では、次のように設定します。

```ini
RUSTFS_OUTBOUND_ALLOW_ORIGINS="http://kc:8080"
```

`scheme://host:port` 形式を使用し、`/realms/rustfs` などのパスは含めません。複数のオリジンはカンマで区切ります。ディスカバリードキュメントの `jwks_uri` または `token_endpoint` が別のプライベートオリジンを使用する場合は、それらも追加します。設定を変更したら RustFS を再起動します。パブリック IP アドレスに解決される公開エンドポイントには、この許可リストは不要です。

必要な許可設定がないと、起動時のディスカバリーが失敗します。設定に `enabled: true` と表示されていても、そのプロバイダーは Console ログインと STS に使用できません。

:::

リバースプロキシまたはロードバランサーを使う場合は、コールバックのクエリ文字列を保持し、認可リクエストとコールバックリクエストを同じ RustFS ノードへルーティングします。処理中の OIDC `state` は、そのノードのローカルにあります。

## 確認

**OIDC 設定** で `default` が有効であり、発行者が `https://keycloak.example.com/realms/rustfs` と一致することを確認します。`rc` でもプロバイダーの設定を確認できます。

以下の例では、`--admin-endpoint` で管理用アドレスを指定した [`rc` のエイリアス](/operations/rc) `local` を使用します。

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Console ログインを試す

Console のログイン画面で **Keycloak** を選択します。

一連の流れを確認します。

1. ブラウザが Keycloak へリダイレクトされます。
2. ユーザーがサインインします。
3. Keycloak が `code` と `state` を付けて RustFS のコールバック URL へリダイレクトします。
4. RustFS が ID トークンを検証し、Console セッションを作成します。
5. ユーザーの `groups` または `roles` クレームから対応付けた権限で Console が開きます。

認証は成功するのにアクセスが拒否される場合は、ID トークンにフラットな `groups` または `roles` クレームがあり、各値が既存の RustFS ポリシー名と完全に一致することを確認します。

## 次のステップ

- Keycloak のグループを割り当てる前に、[ユーザー、グループ、ポリシー](../iam/policies.md)を確認してください。
- [Console のアクセス設定](/administration/console)を確認し、アクセスを信頼できるネットワークに限定します。
