---
title: "反向代理"
description: "为 RustFS S3 API 和控制台选择并配置反向代理。"
---

使用反向代理，通过托管主机名和 TLS 端点对外提供 **RustFS** S3 API 和控制台服务。

建议分别为端口 `9000` 上的 S3 API 和端口 `9001` 上的控制台配置独立主机名。由于 S3 客户端会对请求路径签名，请从对应主机名的根路径提供 S3 API 服务。

## 支持的反向代理

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## 相关配置

当客户端通过虚拟主机式 URL 访问存储桶时，请参阅[虚拟主机访问](/integration/virtual)。