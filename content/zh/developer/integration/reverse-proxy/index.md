---
title: "反向代理"
description: "为 RustFS S3 API 和控制台选择并配置反向代理。"
---

使用反向代理，通过托管主机名和 TLS 端点对外提供 **RustFS** S3 API 和控制台服务。

建议分别为端口 `9000` 上的 S3 API 和端口 `9001` 上的控制台配置独立主机名。由于 S3 客户端会对请求路径签名，请从对应主机名的根路径提供 S3 API 服务。

## 按服务器名称分流 TLS

TLS 透传时，代理无法读取 HTTP 路径，请按服务器名称指示（SNI）分流。每个后端的证书都要覆盖客户端访问的域名。下面的 Nginx 示例需要 stream 和 SSL 预读模块，用来替换同一端口上的 HTTPS 监听。SNI 缺失或未匹配时，代理会在回源前关闭连接。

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

如果代理终止 TLS 后通过 HTTPS 回源，请分别验证后端证书的签发 CA 和证书中的 DNS 名称。回源和健康检查都用该名称发送 SNI。签名请求的 HTTP `Host` 头要保留原值，包括端口。例如，在 [Nginx 指南](./nginx.md) 的控制台 location 中，用以下指令替换原来的 `proxy_pass`。S3 的 location 则使用 S3 后端的证书名称和上游地址。

```nginx
proxy_ssl_server_name on;
proxy_ssl_name management.internal.example.com;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/nginx/certs/backend-ca.pem;
proxy_pass https://rustfs_console;
```

## 逐台切换健康检查

分别直连每个节点的两个端口，发送 `GET /health/ready` 请求。确认返回 HTTP `200` 和最新的 JSON 响应。端口 `9000` 通过 `status: ok` 和 `ready: true` 表示存储就绪。支持独立管理探针的版本在端口 `9001` 只返回 `{"ready":true}`，并带有 `Cache-Control: no-store`，关闭控制台后仍可使用。遇到重定向、HTML 或过期响应时，只从对应的上游组摘除该节点。

旧节点单独分组，保留原先有效的探针。RustFS 1.1.0 开启控制台后，`/rustfs/console/health` 可检查进程存活，`http://localhost:9001/health/ready` 也可能返回存储详情，仅凭 HTTP `200` 无法识别新探针。先验证一个升级节点，再逐组切换。两个入口的签名读取都成功后，再移除旧目标。就绪检查失败时，不要自动降级到存活检查。

## 支持的反向代理

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## 相关配置

当客户端通过虚拟主机式 URL 访问存储桶时，请参阅[虚拟主机访问](/integration/virtual)。