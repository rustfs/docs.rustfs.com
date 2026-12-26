---
title: "Envoy"
description: "将 RustFS 部署在 Envoy 之后，通过终结 TLS 的独立路由分别转发 S3 API 与控制台。"
---

使用 **Envoy** 终结 TLS，并将独立主机名分别路由到 RustFS S3 API 与控制台。本部署在同一个 Docker 网络中运行 Envoy 和单节点 RustFS 实例。你需要 Docker Engine、两条 DNS 记录，以及一张覆盖两个主机名的 TLS 证书（本指南测试环境使用自签名证书）。

本指南使用以下示例主机名：

- S3 API 使用 `s3.example.com`
- 控制台使用 `console.example.com`

请将其替换为解析到 Docker 主机的主机名。

仅允许受信客户端访问 `console.example.com`。示例要求管理端支持独立就绪检查。升级旧部署前请先核对 [TLS 分流与探针迁移](./index.md)。

:::warning[从根路径提供 S3 服务]

不要在 `/s3/` 等路径下发布 S3 API。AWS Signature Version 4 会将请求路径与主机纳入签名，改写任一值都可能导致签名失效。Envoy 会原样转发传入的 `Host` 请求头，从而确保签名有效。

:::

## 1. 创建部署目录

为 Envoy 配置与 TLS 证书创建目录：

```bash
mkdir -p rustfs-envoy/certs
cd rustfs-envoy
```

本地测试可生成覆盖两个主机名的自签名证书：

```bash
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout certs/privkey.pem -out certs/fullchain.pem -days 30 \
  -subj "/CN=*.example.com" \
  -addext "subjectAltName=DNS:s3.example.com,DNS:console.example.com"
```

镜像以 `envoy` 用户运行 Envoy。在 Linux Docker 主机上查询镜像中该用户的 UID，将私钥的属主设为该用户。私钥权限保持为 `0600`，仅允许属主读写。

```bash
envoy_uid="$(docker run --rm --entrypoint id envoyproxy/envoy:v1.34-latest -u envoy)"
chmod a+x certs
chmod a+r certs/fullchain.pem
sudo chmod 600 certs/privkey.pem
sudo chown "$envoy_uid" certs/privkey.pem
```

## 2. 配置 Envoy

创建带 HTTPS 监听器和两个虚拟主机的配置。路由超时设为 `timeout: 0s`（禁用），避免长时间的流式 S3 上传被中断：

```yaml title="envoy.yaml"
static_resources:
  listeners:
  - name: https
    address: {socket_address: {address: 0.0.0.0, port_value: 8443}}
    filter_chains:
    - transport_socket:
        name: envoy.transport_sockets.tls
        typed_config:
          "@type": type.googleapis.com/envoy.extensions.transport_sockets.tls.v3.DownstreamTlsContext
          common_tls_context:
            tls_certificates:
            - certificate_chain: {filename: /certs/fullchain.pem}
              private_key: {filename: /certs/privkey.pem}
      filters:
      - name: envoy.filters.network.http_connection_manager
        typed_config:
          "@type": type.googleapis.com/envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager
          stat_prefix: rustfs_https
          route_config:
            virtual_hosts:
            - name: s3
              domains: ["s3.example.com", "s3.example.com:*"]
              routes:
              - match: {prefix: "/"}
                route: {cluster: rustfs_s3, timeout: 0s}
            - name: console
              domains: ["console.example.com", "console.example.com:*"]
              routes:
              - match: {prefix: "/"}
                route: {cluster: rustfs_console, timeout: 0s}
          http_filters:
          - name: envoy.filters.http.router
            typed_config:
              "@type": type.googleapis.com/envoy.extensions.filters.http.router.v3.Router
  clusters:
  - name: rustfs_s3
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_s3
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: rustfs, port_value: 9000}}}
  - name: rustfs_console
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_console
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: rustfs, port_value: 9001}}}
```

`host:*` 形式的 domain 条目很重要：客户端在非标准端口上发送的是 `Host: s3.example.com:8443`，Envoy 按 authority 匹配时包含端口。

## 3. 启动 Envoy

在与 RustFS 相同的 Docker 网络上运行 Envoy，只发布代理端口：

```bash
docker run -d --name envoy --network oo-rustfs_default -p 8443:8443 \
  -v "$PWD/envoy.yaml":/envoy.yaml:ro \
  -v "$PWD/certs":/certs:ro \
  envoyproxy/envoy:v1.34-latest -c /envoy.yaml
```

## 4. 验证两个端点

用 curl 和 jq 分别检查 S3 和管理端是否就绪。两条命令都应输出 `true`。

```bash
curl -fsS --max-time 5 --cacert certs/fullchain.pem --resolve s3.example.com:8443:127.0.0.1 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://s3.example.com:8443/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0].status == "ok" and .[0].ready == true'

curl -fsS --max-time 5 --cacert certs/fullchain.pem --resolve console.example.com:8443:127.0.0.1 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://console.example.com:8443/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0] == {"ready":true} and .[2]["cache-control"][0] == "no-store"'
```

`-k` 用于跳过证书校验（此处为自签名证书）；使用受信任的证书时去掉该参数即可。

## 5. 通过 Envoy 发送签名 S3 请求

将任意 S3 客户端的端点指向代理即可，如同直接访问 RustFS。将客户端端点配置为 `https://s3.example.com:8443` 并启用路径式寻址；代理证书受信任时，签名后的 AWS Signature Version 4 请求会原样透传。如需在明文 HTTP 下快速测试，可添加一个与 HTTPS 监听器共享相同虚拟主机路由的 HTTP 监听器（端口 8080），然后将端点指向 `http://s3.example.com:8080` 并执行以下命令：

```bash
rc alias set rustfs-envoy http://s3.example.com:8080 <your-access-key> <your-secret-key>
rc ls rustfs-envoy/rclone-demo/
```

```text
[                   ]         0B seed/
[2026-09-29 11:12:41]        5 B write-test.txt
```

由于 Envoy 原样转发 `Host` 请求头，签名可在 RustFS 侧通过校验。

## 多节点后端

对于分布式 RustFS 部署，请将每个节点加入 S3 cluster：

```yaml title="envoy.yaml"
  - name: rustfs_s3
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_s3
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node1, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node2, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node3, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node4, port_value: 9000}}}
```

控制台 cluster 按相同模式使用 `9001` 端口。

## 故障排查

### `Failed to load incomplete private key from path`

确认 `certs/privkey.pem` 的属主 UID 与第 1 步的查询结果一致，权限为 `0600`。在 Docker 主机上重新执行该步骤中设置属主和权限的命令。

### 主机名正确但路由返回 `404`

Envoy 按 authority（含端口）匹配。请如上文配置所示，在每个虚拟主机的 `domains` 中加入 `host:*` 变体。

### 经代理访问 RustFS 返回 `Access Denied`

确认代理没有改写路径或 `Host` 请求头。签名请求必须以客户端签名时的主机名到达 RustFS。

## 后续步骤

- [配置 S3 客户端](/developer/examples/aws-cli)
- [启用虚拟主机式存储桶 URL](/integration/virtual)
- [查看健康检查和就绪状态端点](/operations/status-check)
