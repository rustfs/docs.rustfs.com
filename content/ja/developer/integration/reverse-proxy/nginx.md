---
title: "Nginx"
description: "Nginx をリバースプロキシとして構成し、S3 API と Console を別々の HTTPS エンドポイントで公開する RustFS をデプロイします。"
---

**Nginx** で TLS を終端し、別々のホスト名を RustFS の S3 API と Console へ振り分けます。このデプロイでは、Docker Compose で Nginx とシングルノードの RustFS を動かします。Docker Engine、Docker Compose、DNS レコード 2 件、および両方のホスト名をカバーする TLS 証明書が必要です。

このガイドでは、次のホスト名を例に使います。

- S3 API 用の `s3.example.com`
- Console 用の `console.example.com`

Docker ホストに解決されるホスト名に置き換えます。

`console.example.com` へのアクセスは信頼できるクライアントに限定します。この例は管理用の独立した準備状況チェックを前提としています。旧バージョンを切り替える前に、[TLS の振り分けとヘルスチェックの移行](./index.md)を確認してください。

:::warning[S3 はルートパスから公開する]

`/s3/` のようなパスの下に S3 API を公開しないでください。AWS Signature Version 4 はリクエストパスとホストを署名対象に含めるため、どちらかを書き換えると署名済みリクエストが無効になることがあります。

:::

## 1. デプロイ用ディレクトリを作成する

Nginx の設定と TLS 証明書用のディレクトリを作成します。

```bash
mkdir -p rustfs-nginx/sites rustfs-nginx/certs
cd rustfs-nginx
```

証明書チェーンと秘密鍵を `certs/` へコピーします。

```text
rustfs-nginx/
├── certs/
│   ├── fullchain.pem
│   └── privkey.pem
└── sites/
```

秘密鍵へのアクセスを制限します。

```bash
chmod 600 certs/privkey.pem
```

## 2. RustFS の認証情報を設定する

環境変数ファイルを作成し、認証情報のプレースホルダーを両方とも置き換えます。

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

このファイルはバージョン管理にコミットしないでください。

## 3. Nginx を設定する

公開 HTTPS エンドポイントを指定してリクエストに署名します。ポート `80` でリダイレクトするのは、コンソールの入口 `/` と `/rustfs/console/` に対するクエリのない `GET` と `HEAD` だけです。マップに登録したホスト名とポートだけを受け付けます。外部ポートを変更する場合は、マップと公開ポートを一緒に変更してください。

```nginx title="sites/rustfs.conf"
map "$scheme:$http_host" $rustfs_site {
    default                         "";
    http:console.example.com        console.example.com;
    http:console.example.com:80     console.example.com;
    https:console.example.com       console.example.com;
    https:console.example.com:443   console.example.com;
    https:s3.example.com            s3.example.com;
    https:s3.example.com:443        s3.example.com;
}

map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}

upstream rustfs_s3 {
    server rustfs:9000;
    keepalive 32;
}

upstream rustfs_console {
    server rustfs:9001;
    keepalive 16;
}

server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name console.example.com;

    if ($rustfs_site != $server_name) { return 400; }
    if ($request_method !~ ^(GET|HEAD)$) { return 400; }
    if ($request_uri !~ ^/(rustfs/console/)?$) { return 400; }
    return 301 https://console.example.com$request_uri;
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    ssl_reject_handshake on;
    return 400;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name s3.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    ignore_invalid_headers off;
    if ($rustfs_site != $server_name) { return 400; }

    client_max_body_size 0;
    proxy_buffering off;
    proxy_request_buffering off;

    location / {
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Forwarded "";
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Port "";
        proxy_set_header X-Forwarded-Scheme "";
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection '';
        proxy_cache_convert_head off;
        proxy_next_upstream off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        chunked_transfer_encoding off;
        proxy_pass http://rustfs_s3;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name console.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    if ($rustfs_site != $server_name) { return 400; }

    client_max_body_size 0;
    proxy_buffering off;
    proxy_request_buffering off;

    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Port "";
    proxy_set_header X-Forwarded-Scheme "";
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_next_upstream off;
    proxy_connect_timeout 5s;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location = /rustfs/admin/v5/uploads {
        client_max_body_size 16k;
        proxy_pass http://rustfs_console;
    }

    location / {
        proxy_pass http://rustfs_console;
    }
}
```

[Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) は、デフォルトで `Host` に `$proxy_host` を設定します。この例では、明示したポートを含む検証済みの `$http_host` を転送します。署名対象のパス、連続するスラッシュ、エンコード済みのクエリをそのまま RustFS に渡すため、`proxy_pass` に URI を追加せず、パスの書き換えも行いません。手前のプロキシが実際の接続情報から転送ヘッダーを生成するため、クライアントが転送ヘッダーで転送先を指定することはできません。

どちらのエンドポイントもリクエストとレスポンスをストリーミングします。`16k` の上限は `CreateUpload` の JSON リクエストだけに適用します。メディアと S3 では `client_max_body_size 0` を指定し、サイズの検査を RustFS に任せます。`proxy_next_upstream off` により、障害時に別のノードへの再送を防ぎます。コンソールは WebSocket へのアップグレードもサポートします。サーバー送信イベント（SSE）では、イベントまたはハートビートの送信間隔が最も長くなる場合を想定し、`proxy_read_timeout` をその間隔より長く設定してください。

## 4. Compose ファイルを作成する

デプロイ定義を作成します。

```yaml title="compose.yaml"
services:
  nginx:
    image: nginx:1.25-alpine
    restart: unless-stopped
    depends_on:
      rustfs:
        condition: service_started
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./sites:/etc/nginx/conf.d:ro
      - ./certs:/etc/nginx/certs:ro
    networks:
      rustfs:
        ipv4_address: 172.28.0.2

  rustfs:
    image: rustfs/rustfs:latest
    restart: unless-stopped
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
      RUSTFS_CONSOLE_ENABLE: "true"
      RUSTFS_ADMIN_LEGACY_ON_S3: "false"
      RUSTFS_ADDRESS: ":9000"
      RUSTFS_CONSOLE_ADDRESS: ":9001"
      RUSTFS_TRUSTED_PROXY_NETWORKS: "172.28.0.2"
      RUSTFS_BROWSER_REDIRECT_URL: "https://console.example.com"
      RUSTFS_OBS_LOGGER_LEVEL: error
      RUSTFS_OBS_LOG_DIRECTORY: /logs
    expose:
      - "9000"
      - "9001"
    volumes:
      - rustfs-data:/data
    networks:
      - rustfs

volumes:
  rustfs-data:

networks:
  rustfs:
    ipam:
      config:
        - subnet: 172.28.0.0/24
```

ホストにポートを公開するのは Nginx だけです。RustFS は Nginx コンテナ（`172.28.0.2`）が転送するアドレスを信頼します。他のネットワークと重複する場合は、サブネット、`ipv4_address`、`RUSTFS_TRUSTED_PROXY_NETWORKS` を一緒に変更してください。ポート `9000` と `9001` は内部ネットワークのみで使用します。

## 5. デプロイを検証して起動する

サービスを起動する前に、両方の設定ファイルを検証します。

```bash
docker compose config
docker compose up -d rustfs
docker compose run --rm --no-deps nginx nginx -t
```

Nginx を起動し、両方のサービスを確認します。

```bash
docker compose up -d nginx
docker compose ps
```

Compose は RustFS の起動後にプロキシを起動します。各接続先を個別に監視し、チェックに失敗した場合はログを確認してください。

```bash
docker compose logs nginx
docker compose logs rustfs
```

## 6. 両方のエンドポイントを確認する

curl と jq を使って、S3 と管理用エンドポイントの準備状況を個別に確認します。どちらのコマンドも `true` を出力します。

```bash
curl -fsS --max-time 5 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://s3.example.com/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0].status == "ok" and .[0].ready == true'

curl -fsS --max-time 5 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://console.example.com/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0] == {"ready":true} and .[2]["cache-control"][0] == "no-store"'
```

S3 クライアントのエンドポイントを `https://s3.example.com` に設定し、パススタイルアクセスを有効にします。`https://console.example.com/rustfs/console/` を開いて Console にサインインします。

証明書を更新したら、設定を検証して [Nginx を再読み込み](https://nginx.org/en/docs/control.html)します。既存のワーカープロセスは接続中の処理を続けます。時間のかかる転送や SSE ストリームが終了してから、転送先のノードを停止してください。

```bash
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

## マルチノードのアップストリーム

分散構成の RustFS デプロイでは、各アップストリームの単一サーバーを、すべての RustFS ノードに置き換えます。

```nginx title="sites/rustfs.conf"
upstream rustfs_s3 {
    least_conn;
    server node1.example.net:9000;
    server node2.example.net:9000;
    server node3.example.net:9000;
    server node4.example.net:9000;
  keepalive 32;
}

upstream rustfs_console {
    ip_hash;
    server node1.example.net:9001;
    server node2.example.net:9001;
    server node3.example.net:9001;
    server node4.example.net:9001;
  keepalive 16;
}
```

OpenID Connect（OIDC）でログインするときは、`state` を発行したノードがコールバックを受け取る必要があります。ログインが完了するまで、クライアントのアドレスと `ip_hash` の転送先リストを変更しないでください。各ノードの `RUSTFS_BROWSER_REDIRECT_URL` に同じコンソールの公開 URL を設定します。外部ポートやパスのプレフィックスを含め、プロバイダーに登録したコールバック URL をそのまま使用してください。ノード間の内部 RPC 用にポート `9000` を開放します。

## 次のステップ

- [S3 クライアントを設定する](/ja/developer/examples/aws-cli)
- [仮想ホスト形式のバケット URL を有効にする](/ja/integration/virtual)
- [ヘルスチェックと Readiness エンドポイントを確認する](/ja/operations/status-check)
