---
title: "Traefik"
description: "将 RustFS 部署在 Traefik 之后，并为独立的 S3 API 和控制台主机名启用自动 TLS。"
---

使用 **Traefik** 及其 Docker Provider 发现 RustFS、从 Let's Encrypt 获取 TLS 证书，并将不同的主机名分别路由到 S3 API 和控制台。你需要 Docker Engine、Docker Compose、一台公网服务器，以及两条解析到该服务器的 DNS 记录。

本指南使用以下示例主机名：

- S3 API 使用 `s3.example.com`
- 控制台使用 `console.example.com`

请将它们替换为你的公网主机名。ACME HTTP-01 质询要求端口 `80` 和 `443` 可从外部访问。

仅允许受信客户端访问 `console.example.com`。示例要求管理端支持独立就绪检查。升级旧部署前请先核对 [TLS 分流与探针迁移](./index.md)。

:::warning[从根路径提供 S3 服务]

不要在 `/s3/` 等路径下发布 S3 API。AWS Signature Version 4 会将请求路径和主机纳入签名，因此重写任一值都可能导致签名请求失效。

:::

## 1. 创建部署目录

创建目录和一个空的 ACME 存储文件。Traefik 要求此文件具有严格的权限：

```bash
mkdir rustfs-traefik
cd rustfs-traefik
touch acme.json
chmod 600 acme.json
```

## 2. 设置部署变量

创建环境变量文件并替换各项占位值：

```ini title=".env"
S3_HOSTNAME=s3.example.com
CONSOLE_HOSTNAME=console.example.com
ACME_EMAIL=admin@example.com
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

请使用能够接收证书到期通知的电子邮件地址。不要将 `.env` 或 `acme.json` 提交到版本控制系统。

## 3. 创建 Compose 文件

创建 Traefik 和 RustFS 服务：

```yaml title="compose.yaml"
services:
  traefik:
    image: traefik:v3.6.5
    restart: unless-stopped
    command:
      - --log.level=INFO
      - --accesslog=true
      - --providers.docker=true
      - --providers.docker.endpoint=unix:///var/run/docker.sock
      - --providers.docker.exposedbydefault=false
      - --providers.docker.network=rustfs
      - --entrypoints.web.address=:80
      - --entrypoints.websecure.address=:443
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --certificatesresolvers.le.acme.email=${ACME_EMAIL}
      - --certificatesresolvers.le.acme.storage=/etc/traefik/acme.json
      - --certificatesresolvers.le.acme.httpchallenge=true
      - --certificatesresolvers.le.acme.httpchallenge.entrypoint=web
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - ./acme.json:/etc/traefik/acme.json
    networks:
      - rustfs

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
      RUSTFS_OBS_LOGGER_LEVEL: error
      RUSTFS_OBS_LOG_DIRECTORY: /logs
    expose:
      - "9000"
      - "9001"
    volumes:
      - rustfs-data:/data
    labels:
      - traefik.enable=true
      - traefik.docker.network=rustfs
      - traefik.http.routers.rustfs-s3.rule=Host(`${S3_HOSTNAME}`)
      - traefik.http.routers.rustfs-s3.entrypoints=websecure
      - traefik.http.routers.rustfs-s3.tls=true
      - traefik.http.routers.rustfs-s3.tls.certresolver=le
      - traefik.http.routers.rustfs-s3.service=rustfs-s3
      - traefik.http.services.rustfs-s3.loadbalancer.server.port=9000
      - traefik.http.services.rustfs-s3.loadbalancer.passhostheader=true
      - traefik.http.services.rustfs-s3.loadbalancer.healthcheck.path=/health/ready
      - traefik.http.services.rustfs-s3.loadbalancer.healthcheck.status=200
      - traefik.http.services.rustfs-s3.loadbalancer.healthcheck.followredirects=false
      - traefik.http.routers.rustfs-console.rule=Host(`${CONSOLE_HOSTNAME}`)
      - traefik.http.routers.rustfs-console.entrypoints=websecure
      - traefik.http.routers.rustfs-console.tls=true
      - traefik.http.routers.rustfs-console.tls.certresolver=le
      - traefik.http.routers.rustfs-console.service=rustfs-console
      - traefik.http.services.rustfs-console.loadbalancer.server.port=9001
      - traefik.http.services.rustfs-console.loadbalancer.passhostheader=true
      - traefik.http.services.rustfs-console.loadbalancer.healthcheck.path=/health/ready
      - traefik.http.services.rustfs-console.loadbalancer.healthcheck.status=200
      - traefik.http.services.rustfs-console.loadbalancer.healthcheck.followredirects=false
    networks:
      - rustfs

volumes:
  rustfs-data:

networks:
  rustfs:
    name: rustfs
```

两个路由器使用不同的主机规则和后端端口。RustFS 不会在 Docker 主机上发布端口 `9000` 或 `9001`，Traefik Dashboard 也不会对外公开。

:::note[Docker Socket 访问]

Traefik 通过只读 Docker Socket 挂载读取容器标签。任何能够修改 Docker 工作负载的用户都可以影响 Docker Provider 发现的路由，请严格限制对代理主机上 Docker 的访问权限。

:::

## 4. 验证并启动部署

校验并解析 Compose 配置，确认所有变量均已正确替换：

```bash
docker compose config
```

启动两个服务：

```bash
docker compose up -d
docker compose ps
```

查看 Traefik 日志，等待其完成 ACME 质询并签发两张证书：

```bash
docker compose logs --follow traefik
```

如果证书签发失败，请确认两条 DNS 记录均解析到此主机，并且端口 `80` 和 `443` 可从互联网访问。Let's Encrypt 存在速率限制，请先修正 DNS 和防火墙问题，切勿反复重建部署。

## 5. 验证两个端点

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

如果 S3 对象键包含百分号（`%`），Traefik v3.6.5 会返回 HTTP `400`。客户端会将百分号编码为请求路径中的 `%25`，Traefik 的默认路径检查会在请求到达 RustFS 前将其拒绝。请保留默认路径检查，并为通过此端点访问的对象使用不含 `%` 的键。详见 [Traefik 关于路径中编码字符的说明](https://doc.traefik.io/traefik/migrate/v3/#encoded-characters-in-request-path)。

## 多节点服务

对于外部多节点 RustFS 集群，请在 `traefik` 服务中启用 Traefik File Provider：

```yaml title="compose.yaml"
services:
  traefik:
    command:
      - --providers.file.filename=/etc/traefik/dynamic.yaml
      - --providers.file.watch=true
    volumes:
      - ./dynamic.yaml:/etc/traefik/dynamic.yaml:ro
```

创建包含每个 RustFS 节点的动态配置：

```yaml title="dynamic.yaml"
http:
  routers:
    rustfs-s3:
      rule: Host(`s3.example.com`)
      entryPoints:
        - websecure
      service: rustfs-s3
      tls:
        certResolver: le
    rustfs-console:
      rule: Host(`console.example.com`)
      entryPoints:
        - websecure
      service: rustfs-console
      tls:
        certResolver: le

  services:
    rustfs-s3:
      loadBalancer:
        passHostHeader: true
        healthCheck:
          path: /health/ready
          status: 200
          followRedirects: false
          interval: 10s
          timeout: 5s
        servers:
          - url: http://node1.example.net:9000
          - url: http://node2.example.net:9000
          - url: http://node3.example.net:9000
          - url: http://node4.example.net:9000
    rustfs-console:
      loadBalancer:
        passHostHeader: true
        sticky:
          cookie:
            name: rustfs_console
            secure: true
            httpOnly: true
        healthCheck:
          path: /health/ready
          status: 200
          followRedirects: false
          interval: 10s
          timeout: 5s
        servers:
          - url: http://node1.example.net:9001
          - url: http://node2.example.net:9001
          - url: http://node3.example.net:9001
          - url: http://node4.example.net:9001
```

使用 OpenID Connect 时，请为控制台服务配置粘性会话。正在进行的登录会将其 `state` 存储在一个 RustFS 节点上，回调必须返回该节点。请保持 RustFS 节点之间的端口 `9000` 直接开放，因为内部节点 RPC 使用同一监听器。

## 后续步骤

- [配置 S3 客户端](/developer/examples/aws-cli)
- [启用虚拟主机式存储桶 URL](/integration/virtual)
- [查看健康检查和就绪状态端点](/operations/status-check)