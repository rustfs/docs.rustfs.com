---
title: "虚拟主机式寻址请求"
description: "为 RustFS 配置路径式寻址和虚拟主机式寻址 S3 URL。"
---

RustFS 支持以下两种 S3 URL 寻址方式：

1. 虚拟主机式寻址
2. 路径式寻址

两者的区别在于存储桶名称在 URL 中的位置。

## 路径式寻址

路径式寻址为默认模式。在路径式 URL 中，存储桶名称位于端点之后。

示例（存储桶：`my-bucket`，主机：`rustfs.example.com`）：

```text
http://rustfs.example.com/my-bucket
```

:::note[无需额外配置]

路径式寻址无需设置 `RUSTFS_SERVER_DOMAINS` 即可直接使用。

:::

## 虚拟主机式寻址

在虚拟主机式 URL 中，存储桶名称作为主机名的一部分。

示例（存储桶：`my-bucket`，主机：`rustfs.example.com`）：

```text
http://my-bucket.rustfs.example.com/
```

### 配置域名

1. 创建通配符 DNS 解析记录（例如将 `*.rustfs.example.com` 指向服务器 IP 地址）。
2. 在服务配置中设置 `RUSTFS_SERVER_DOMAINS=rustfs.example.com`（Linux 编辑 `/etc/default/rustfs`，Docker 或 Kubernetes 配置同名环境变量）。若客户端直接访问 S3 API 监听器自身端口，请勿在域名中包含端口。
3. 重启 RustFS（systemd 部署执行 `sudo systemctl restart rustfs`）。

虚拟主机式路由作用于 S3 API 监听器（默认端口为 `9000`）。RustFS 会自动匹配携带该监听端口的 `Host` 请求头。`RUSTFS_SERVER_DOMAINS` 不适用于控制台监听器（默认端口为 `9001`），该监听器提供控制台服务，不处理 S3 API 请求。仅当客户端通过其他端口访问 RustFS 时（例如经由 `8000` 端口的反向代理），才需在 `RUSTFS_SERVER_DOMAINS` 中包含端口号：

```ini title="/etc/default/rustfs"
RUSTFS_SERVER_DOMAINS=rustfs.example.com:8000
```

配置完成后，如下请求将按虚拟主机式寻址路由：

```text
http://my-bucket.rustfs.example.com:8000/
```

:::warning[匹配 Host 请求头]

`RUSTFS_SERVER_DOMAINS` 的值必须与客户端发送的 `Host` 请求头（含端口，如有）完全一致。

:::

## 下一步

- [S3 API 概述](/administration/protocols/s3)
- [环境变量参考](/reference/environment-variables)
