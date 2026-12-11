---
title: mTLS
description: 为 Helm chart 部署的 RustFS Pod 配置双向 TLS。
---

该 Chart 可为 RustFS Pod 间通信启用双向 TLS（mTLS）。启用后，RustFS 会强制校验客户端证书，生成的对等节点 URL 将使用 HTTPS，并将服务端证书、客户端证书及 CA 证书挂载至每个 Pod 中。

## 环境要求

mTLS 使用 cert-manager 的 `Issuer` 和 `Certificate` 资源。启用前请安装 cert-manager，并确认其 CRD 可用：

```bash
kubectl get crd certificates.cert-manager.io issuers.cert-manager.io
```

## 1. 使用 chart 管理的 CA

将以下设置添加到现有 values 文件：

```yaml title="values.yaml"
mtls:
  enabled: true
```

升级 release：

```bash
helm upgrade rustfs ./helm/rustfs \
  --namespace rustfs \
  -f values.yaml
```

Chart 会自动创建自签名根 CA、命名空间级 Issuer 以及服务端和客户端 Certificate，将生成的 Secret 挂载至各 Pod，并为 RustFS 配置 `RUSTFS_SERVER_MTLS_ENABLE=1` 与 `RUSTFS_TLS_PATH=/opt/tls`。健康探针同样会使用生成的客户端证书。

## 2. 使用现有 Issuer

如需使用平台已管理的 Issuer 或 ClusterIssuer，请配置其引用：

```yaml title="values.yaml"
mtls:
  enabled: true
  existingIssuerRef:
    enabled: true
    name: internal-ca
    kind: ClusterIssuer
    group: cert-manager.io
```

该 issuer 必须处于就绪状态，并能够在 `rustfs` 命名空间中签发服务器和客户端证书。对于命名空间级 issuer，请使用 `kind: Issuer`。

## 3. 验证 mTLS

```bash
kubectl -n rustfs get issuer,certificate,secret
kubectl -n rustfs describe certificate rustfs-server-tls
kubectl -n rustfs describe certificate rustfs-client-tls
kubectl -n rustfs get pods
```

对于名为 `rustfs` 的 release，生成的证书 Secret 是 `rustfs-server-tls` 和 `rustfs-client-tls`。

:::warning[规划外部访问]

启用 mTLS 后，客户端必须提供受信任的证书。为现有部署开启 mTLS 前，请确认 Ingress 控制器及其他外部客户端如何携带该证书。

:::
