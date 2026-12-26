---
title: "Reverse Proxy"
description: "Choose and configure a reverse proxy for the RustFS S3 API and Console."
---

Use a reverse proxy to expose the **RustFS** S3 API and Console through managed hostnames and TLS endpoints.

We recommend using separate hostnames for the S3 API on port `9000` and the Console on port `9001`. Serve the S3 API from the root of its hostname because S3 clients sign the request path.

## Route TLS by server name

With TLS passthrough, route by Server Name Indication (SNI). The proxy cannot inspect HTTP paths. Each backend must present a certificate valid for its public hostname. This Nginx example requires the stream and SSL preread modules. Use it instead of the HTTPS listener on the same port. A missing or unknown SNI closes the connection before it reaches RustFS.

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

If you terminate TLS at the proxy and use HTTPS upstream, verify the issuing CA and the DNS name on each backend certificate. Use that name for upstream SNI and health checks. Preserve the original HTTP `Host` header, including any port, for signed requests. For example, in the [Nginx guide](./nginx.md), replace the Console location’s `proxy_pass` with these directives. Use the S3 certificate name and S3 upstream in the other location.

```nginx
proxy_ssl_server_name on;
proxy_ssl_name management.internal.example.com;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/nginx/certs/backend-ca.pem;
proxy_pass https://rustfs_console;
```

## Change health checks one backend at a time

Probe each node directly on both ports. Require a fresh HTTP `200` JSON response from `GET /health/ready`. Port `9000` reports storage readiness with `status: ok` and `ready: true`. On builds with independent management readiness, port `9001` returns only `{"ready":true}` with `Cache-Control: no-store`, even with the Console disabled. Reject redirects, HTML and stale responses. Remove a failing target only from the affected pool.

Keep older nodes in a separate pool with their working probe. With the Console enabled, RustFS 1.1.0 serves `/rustfs/console/health` for liveness and can return storage details on `http://localhost:9001/health/ready`. HTTP `200` alone cannot identify the new probe. Validate one upgraded node, switch one pool at a time and keep the previous targets available until signed reads succeed through both routes. Never fall back to liveness on a readiness failure.

## Supported guides

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## Related configuration

See [Virtual-Host Access](/integration/virtual) when clients access buckets through virtual-hosted-style URLs.