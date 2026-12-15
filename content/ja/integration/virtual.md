---
title: "仮想ホスト形式"
description: "RustFS でパススタイルアクセスと仮想ホスト形式の S3 URL を設定します。"
---

RustFS は、次の 2 つの S3 URL 形式に対応しています。

1. 仮想ホスト形式
2. パススタイルアクセス

2 つの形式の違いは、URL 内でバケット名がどこに配置されるかです。

## パススタイルアクセス

パススタイルアクセスが既定です。パススタイルの URL では、バケット名がエンドポイントの後ろに続きます。

例（バケット: `my-bucket`、ホスト: `rustfs.example.com`）:

```text
http://rustfs.example.com/my-bucket
```

:::note[追加設定は不要]

パススタイルアクセスは、`RUSTFS_SERVER_DOMAINS` を設定しなくても動作します。

:::

## 仮想ホスト形式

仮想ホスト形式の URL では、バケット名がホスト名の一部になります。

例（バケット: `my-bucket`、ホスト: `rustfs.example.com`）:

```text
http://my-bucket.rustfs.example.com/
```

### ドメインの設定

1. ワイルドカード DNS レコードを作成します（例: `*.rustfs.example.com` → サーバーの IP アドレス）。
2. サーバー設定に `RUSTFS_SERVER_DOMAINS=rustfs.example.com` を指定します（Linux では `/etc/default/rustfs`、Docker や Kubernetes では同じ環境変数）。クライアントが S3 API リスナー自身のポートに接続する場合は、ポート番号を含めないでください。
3. RustFS を再起動します（systemd インストール環境では `sudo systemctl restart rustfs`）。

仮想ホストのルーティングは、S3 API リスナー（既定ポートは `9000`）に適用されます。RustFS は、そのリスナーのポートを使用する `Host` ヘッダーと自動的に照合します。`RUSTFS_SERVER_DOMAINS` は Console リスナー（既定ポートは `9001`）には適用されません。Console リスナーは S3 API ではなく Console を提供します。ポート `8000` のプロキシなど、別のポート経由でクライアントが RustFS に接続する場合に限り、`RUSTFS_SERVER_DOMAINS` にポートを含めます。

```ini title="/etc/default/rustfs"
RUSTFS_SERVER_DOMAINS=rustfs.example.com:8000
```

これにより、次のようなリクエストが仮想ホスト形式でルーティングされます。

```text
http://my-bucket.rustfs.example.com:8000/
```

:::warning[Host ヘッダーとの一致]

`RUSTFS_SERVER_DOMAINS` の値は、クライアントが送信する `Host` ヘッダー（ポートが含まれる場合はそのポートも含む）と完全に一致する必要があります。

:::

## 次のステップ

- [S3 API の概要](/ja/administration/protocols/s3)
- [環境変数](/ja/reference/environment-variables)
