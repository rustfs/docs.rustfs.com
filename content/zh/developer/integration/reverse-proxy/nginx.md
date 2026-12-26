---
title: "Nginx"
description: "将 RustFS 部署在 Nginx 之后，为 S3 API 和控制台配置独立的 HTTPS 端点。"
---

使用 **Nginx** 终结 TLS，并将不同的主机名分别路由到 RustFS S3 API 和控制台。此部署使用 Docker Compose 运行 Nginx 和单节点 RustFS 实例。你需要 Docker Engine、Docker Compose、两条 DNS 记录，以及一张涵盖两个主机名的 TLS 证书。

本指南使用以下示例主机名：

- S3 API 使用 `s3.example.com`
- 控制台使用 `console.example.com`

请将它们替换为解析到 Docker 主机的主机名。

仅允许受信客户端访问 `console.example.com`。示例要求管理端支持独立就绪检查。升级旧部署前请先核对 [TLS 分流与探针迁移](./index.md)。

:::warning[从根路径提供 S3 服务]

不要在 `/s3/` 等路径下发布 S3 API。AWS Signature Version 4 会将请求路径和主机纳入签名，因此重写任一值都可能导致签名请求失效。

:::

## 1. 创建部署目录

为 Nginx 配置和 TLS 证书创建目录：

```bash
mkdir -p rustfs-nginx/sites rustfs-nginx/certs
cd rustfs-nginx
```

将证书链和私钥复制到 `certs/`：

```text
rustfs-nginx/
├── certs/
│   ├── fullchain.pem
│   └── privkey.pem
└── sites/
```

限制对私钥的访问：

```bash
chmod 600 certs/privkey.pem
```

## 2. 设置 RustFS 凭证

创建环境变量文件并替换两个凭证占位符：

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

不要将此文件提交到版本控制系统。

## 3. 配置 Nginx

请使用对外的 HTTPS 地址签名。端口 `80` 仅重定向控制台入口 `/` 和 `/rustfs/console/` 上不带查询参数的 `GET` 与 `HEAD` 请求。映射表只接受列出的主机名和端口。如需改用其他外部端口，请同时修改映射表和发布端口。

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

[Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) 默认将 `Host` 设为 `$proxy_host`。这里改为传递校验后的 `$http_host`，保留显式端口。请勿在 `proxy_pass` 后追加 URI 或改写路径，确保签名路径、连续斜线和编码后的查询参数原样到达 RustFS。边缘代理根据实际连接重建转发头，客户端无法通过这些头选择上游。

两个入口均以流式传输请求和响应。`16k` 上限仅适用于 `CreateUpload` 的 JSON 请求。媒体和 S3 入口通过 `client_max_body_size 0` 将大小检查交给 RustFS。`proxy_next_upstream off` 阻止 Nginx 向其他节点重发请求。控制台还支持升级到 WebSocket。使用服务器发送事件（SSE）时，请将 `proxy_read_timeout` 设为大于相邻事件或心跳的最长预期间隔。

## 4. 创建 Compose 文件

创建部署定义：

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

只有 Nginx 发布主机端口。RustFS 仅信任来自 Nginx 容器 `172.28.0.2` 的转发地址。如有网段冲突，请同时调整子网、`ipv4_address` 和 `RUSTFS_TRUSTED_PROXY_NETWORKS`。端口 `9000` 和 `9001` 仅对内开放。

## 5. 验证并启动部署

启动服务前验证两个配置文件：

```bash
docker compose config
docker compose up -d rustfs
docker compose run --rm --no-deps nginx nginx -t
```

启动 Nginx 并检查两个服务：

```bash
docker compose up -d nginx
docker compose ps
```

RustFS 启动后，Compose 就会启动代理。请单独监控每个上游，检查失败时查看日志。

```bash
docker compose logs nginx
docker compose logs rustfs
```

## 6. 验证两个端点

用 curl 和 jq 分别检查 S3 和管理端是否就绪。两条命令都应输出 `true`。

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

将 S3 客户端端点配置为 `https://s3.example.com` 并启用路径式寻址，然后打开 `https://console.example.com/rustfs/console/` 登录控制台。

更新证书后，请先检查配置，再[重载 Nginx](https://nginx.org/en/docs/control.html)。旧工作进程会继续处理现有连接。停用上游节点前，请等待大文件传输和 SSE 长连接结束。

```bash
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

## 多节点上游

对于分布式 RustFS 部署，请将每个上游中的单台服务器替换为所有 RustFS 节点：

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

使用 OpenID Connect（OIDC）登录时，回调必须送达签发 `state` 的节点。登录完成前，请保持客户端地址和 `ip_hash` 上游列表不变。将各节点的 `RUSTFS_BROWSER_REDIRECT_URL` 设为同一个控制台外部地址。保留在身份提供商登记的完整回调地址，包括外部端口和路径前缀。节点间需开放端口 `9000`，供内部 RPC 使用。

## 后续步骤

- [配置 S3 客户端](/developer/examples/aws-cli)
- [启用虚拟主机式存储桶 URL](/integration/virtual)
- [查看健康检查和就绪状态端点](/operations/status-check)