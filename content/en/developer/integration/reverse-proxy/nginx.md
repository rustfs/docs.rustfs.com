---
title: "Nginx"
description: "Deploy RustFS behind Nginx with separate HTTPS endpoints for the S3 API and Console."
---

Use **Nginx** to terminate TLS and route separate hostnames to the RustFS S3 API and Console. This deployment runs Nginx and a single-node RustFS instance with Docker Compose. You need Docker Engine, Docker Compose, two DNS records, and a TLS certificate that covers both hostnames.

This guide uses these example hostnames:

- `s3.example.com` for the S3 API
- `console.example.com` for the Console

Replace them with hostnames that resolve to the Docker host.

Restrict `console.example.com` to trusted clients. The examples assume independent management readiness. Check [TLS routing and probe migration](./index.md) before switching an older deployment.

:::warning[Serve S3 from the root path]

Do not publish the S3 API under a path such as `/s3/`. AWS Signature Version 4 includes the request path and host, so rewriting either value can invalidate signed requests.

:::

## 1. Create the deployment directories

Create directories for the Nginx configuration and TLS certificate:

```bash
mkdir -p rustfs-nginx/sites rustfs-nginx/certs
cd rustfs-nginx
```

Copy your certificate chain and private key into `certs/`:

```text
rustfs-nginx/
├── certs/
│   ├── fullchain.pem
│   └── privkey.pem
└── sites/
```

Restrict access to the private key:

```bash
chmod 600 certs/privkey.pem
```

## 2. Set RustFS credentials

Create an environment file and replace both credential placeholders:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Do not commit this file to source control.

## 3. Configure Nginx

Sign requests for the public HTTPS endpoint. Port `80` redirects only `GET` and `HEAD` on the Console entry paths `/` and `/rustfs/console/` without a query. The map accepts only the listed hostnames and ports. For another public port, update the map and the published port together.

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

By default, [Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) sends `$proxy_host` as `Host`. This example forwards the validated `$http_host`, including any explicit port. Keep `proxy_pass` free of a URI suffix and avoid rewrites so the signed path, repeated slashes, and encoded query reach RustFS unchanged. The edge proxy rebuilds the forwarding headers from the connection. Clients cannot select an upstream with those headers.

Both upstreams stream requests and responses. The `16k` limit applies only to the `CreateUpload` JSON request. For the media and S3 endpoints, `client_max_body_size 0` leaves size checks to RustFS. `proxy_next_upstream off` prevents a second attempt on another node. The Console also supports WebSocket upgrades. For server-sent events (SSE), set `proxy_read_timeout` above the longest expected gap between events or heartbeats.

## 4. Create the Compose file

Create the deployment definition:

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

Only Nginx publishes host ports. RustFS trusts forwarded addresses from the Nginx container at `172.28.0.2`. If the subnet overlaps another network, change the subnet, `ipv4_address`, and `RUSTFS_TRUSTED_PROXY_NETWORKS` together. Keep ports `9000` and `9001` private.

## 5. Validate and start the deployment

Validate both configuration files before starting the services:

```bash
docker compose config
docker compose up -d rustfs
docker compose run --rm --no-deps nginx nginx -t
```

Start Nginx and check both services:

```bash
docker compose up -d nginx
docker compose ps
```

Compose starts the proxy when RustFS starts. Monitor each upstream separately and inspect the logs if a check fails.

```bash
docker compose logs nginx
docker compose logs rustfs
```

## 6. Verify both endpoints

Check S3 and management readiness separately. With curl and jq, each command should print `true`.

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

Configure S3 clients with `https://s3.example.com` as the endpoint and enable path-style addressing. Open `https://console.example.com/rustfs/console/` to sign in to the Console.

After a certificate change, validate the configuration and [reload Nginx](https://nginx.org/en/docs/control.html). Old workers finish active connections. Allow long transfers and SSE streams to drain before stopping an upstream.

```bash
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

## Multi-node upstreams

For a distributed RustFS deployment, replace the single server in each upstream with all RustFS nodes:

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

During OpenID Connect (OIDC) login, the node that issued `state` must also receive the callback. Keep the client address and `ip_hash` upstream list stable until sign-in finishes. Set `RUSTFS_BROWSER_REDIRECT_URL` to the same public Console URL on every node. Preserve the exact callback URL registered with the provider, including any external port and path prefix. Keep port `9000` open between nodes for internal RPC.

## Next steps

- [Configure an S3 client](/developer/examples/aws-cli)
- [Enable virtual-hosted-style bucket URLs](/integration/virtual)
- [Review health and readiness endpoints](/operations/status-check)