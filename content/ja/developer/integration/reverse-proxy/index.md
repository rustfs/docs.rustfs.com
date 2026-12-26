---
title: "リバースプロキシ"
description: "RustFS の S3 API と Console 向けに、リバースプロキシを選択して設定します。"
---

リバースプロキシを使い、自社で管理するホスト名と TLS エンドポイント経由で **RustFS** の S3 API と Console を公開します。

S3 API（ポート `9000`）と Console（ポート `9001`）には、別々のホスト名を使うことを推奨します。S3 クライアントはリクエストパスに署名するため、S3 API はホスト名のルートパスから公開します。

## サーバー名に基づく TLS の振り分け

TLS パススルーではプロキシから HTTP パスを確認できないため、Server Name Indication（SNI）で接続を振り分けます。各バックエンドには、クライアントが接続するホスト名を含む証明書が必要です。次の Nginx の例では stream モジュールと SSL preread モジュールを使用し、同じポートの HTTPS リスナーを置き換えます。SNI が指定されていない場合や登録した名前と一致しない場合は、RustFS に接続する前に通信を終了します。

```nginx
stream {
    upstream rustfs_s3_tls { server rustfs:9000; }
    upstream rustfs_management_tls { server rustfs:9001; }

    map $ssl_preread_server_name $rustfs_origin {
        s3.example.com      rustfs_s3_tls;
        console.example.com rustfs_management_tls;
        default             "";
    }

    server {
        listen 443;
        ssl_preread on;
        proxy_next_upstream off;
        proxy_pass $rustfs_origin;
    }
}
```

プロキシで TLS を終端し、バックエンドに HTTPS で接続する場合は、バックエンドごとに証明書の発行元 CA と証明書に記載された DNS 名を検証します。バックエンドへの接続とヘルスチェックの両方で、その名前を SNI に指定します。署名付きリクエストの HTTP `Host` ヘッダーはポート番号も含めて保持します。[Nginx ガイド](./nginx.md)の Console 用 location では、`proxy_pass` を次の設定に置き換えます。S3 用の location には S3 の証明書名と接続先を指定してください。

```nginx
proxy_ssl_server_name on;
proxy_ssl_name management.internal.example.com;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/nginx/certs/backend-ca.pem;
proxy_pass https://rustfs_console;
```

## ヘルスチェックを段階的に切り替える

各ノードの両ポートに直接 `GET /health/ready` を送信し、最新の JSON 応答と HTTP `200` を確認します。ポート `9000` では `status: ok` と `ready: true` がストレージの準備完了を示します。管理用の独立した準備状況チェックに対応するバージョンでは、Console を無効にしてもポート `9001` からは `{"ready":true}` のみが返り、`Cache-Control: no-store` が付きます。リダイレクト、HTML、古い応答は失敗として扱い、該当のプールからだけ対象ノードを外します。

旧バージョンのノードは別のプールにまとめ、従来のチェックを維持します。RustFS 1.1.0 で Console が有効な場合、`/rustfs/console/health` はプロセスの稼働を確認します。`http://localhost:9001/health/ready` ではストレージの詳細が返ることもあるため、HTTP `200` だけでは新しいチェックを識別できません。まず更新したノードを 1 台確認し、プールごとに切り替えます。両方の経路で署名付きの読み取りが成功するまで以前の接続先を残してください。準備状況チェックが失敗しても、死活監視に自動で切り替えないでください。

## 対応ガイド

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## 関連する設定

クライアントが仮想ホスト形式の URL でバケットにアクセスする場合は、[仮想ホスト形式のアクセス](/ja/integration/virtual)を参照します。
