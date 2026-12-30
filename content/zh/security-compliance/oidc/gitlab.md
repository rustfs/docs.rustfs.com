---
title: "GitLab"
description: "将 GitLab 配置为 OpenID Connect 身份提供商，实现 RustFS 控制台单点登录。"
---

RustFS 通过 OpenID Connect（OIDC）授权码流程与 **GitLab** 集成。本页示例使用 RustFS 默认提供商 ID `default`。

## 前置条件

开始前，请准备：

- [已安装的 GitLab 实例](https://about.gitlab.com/install/)，并拥有该实例管理区域（Admin Area）的访问权限。
- 可在受信网络内通过 HTTPS 访问的控制台。
- 仅授予 GitLab 用户所需权限的 RustFS 策略。

## 概述

浏览器登录流程如下：

1. RustFS 发起包含 PKCE（Proof Key for Code Exchange，授权码交换证明）S256 质询的授权码请求。
2. GitLab 验证用户身份，并携带 `code` 和 `state` 将浏览器重定向回 RustFS。
3. RustFS 向 GitLab 令牌端点交换授权码。
4. RustFS 校验 ID 令牌的签名、签发者、受众、有效期和 nonce。
5. RustFS 分配已配置的本地身份与访问管理（IAM）策略，并为控制台会话签发临时凭证。

GitLab 负责认证用户身份，RustFS 策略则负责授权 S3 操作和管理操作。

下文示例使用以下参数，请按实际环境替换主机名与客户端密钥：

| 设置 | 示例 |
| --- | --- |
| GitLab 签发者（issuer） | `https://gitlab.example.com` |
| GitLab 应用 ID | `<gitlab-application-id>` |

## 配置

### GitLab 配置

#### 创建 OAuth 应用

1. 以管理员身份登录 GitLab。
2. 打开 **Admin Area**，选择 **Applications**，然后选择 **New application**。
3. 输入应用名称 `RustFS OIDC`。
4. **Redirect URI** — 使用该控制台部署的运维人员提供的完整 HTTPS 重定向 URI。用户浏览器必须能访问这个地址。不要使用通配符。
5. 启用 **Confidential**。
6. 如需由用户确认授权，保持 **Trusted** 关闭。
7. 勾选 `openid`、`profile` 和 `email` 权限范围（scope）。
8. 保存应用，并复制生成的 Application ID 和 Secret。

有关应用管理的详细信息，请参阅 [GitLab OAuth 提供商文档](https://docs.gitlab.com/integration/oauth_provider/)。

### RustFS 配置

1. 在控制台打开**OIDC 配置**，选择**新增提供方**。如果已有 `default`，直接选中它。由环境变量管理的提供方在控制台中只读。
2. 新增时将**提供方 ID**设为 `default`。将**显示名称**设为 `GitLab`，打开**已启用**。
3. 在**配置 URL**中填入发现文档地址，例如 `https://gitlab.example.com/.well-known/openid-configuration`。填写 GitLab 提供的**客户端 ID**和**客户端密钥**。将**作用域**设为 `openid,profile,email`。
4. 关闭**使用动态重定向 URI**，将已在 GitLab 登记的 URI 原样填入**重定向 URI**。
5. 在**角色策略**中填写适用于该提供方所有用户的策略名称。通过该提供方登录的每个人都会获得这份策略的权限。
6. 选择**校验**。解决发现文档或证书错误后，选择**保存**。如果控制台提示需要重启，先重启 RustFS，再测试登录。

使用反向代理或负载均衡器时，请保留回调查询字符串，并将授权请求和回调请求路由到同一个 RustFS 节点。进行中的 OIDC `state` 位于该节点本地。

## 验证

在**OIDC 配置**中确认 `default` 已启用，并核对签发者地址是否与 `https://gitlab.example.com` 一致。也可用 `rc` 查看提供方配置。

以下示例使用 [`rc` 别名](/operations/rc) `local`，配置别名时用 `--admin-endpoint` 指定管理地址。

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### 测试控制台登录

在控制台登录页选择 **GitLab**。

![RustFS 控制台登录页面中的 Login with GitLab 选项](./images/rustfs-console-gitlab-oidc.png)

验证完整流程：

1. 浏览器重定向到 GitLab。
2. 用户登录，并在出现提示时授权应用。
3. GitLab 使用 `code` 和 `state` 重定向到 RustFS 回调 URL。
4. RustFS 验证 ID 令牌并创建控制台会话。
5. 控制台以已配置的 RustFS 策略打开。

如果提示重定向地址不匹配，逐项核对 GitLab 应用的 **Redirect URI** 与控制台的**重定向 URI**，包括协议、主机名、端口和路径。

## 后续步骤

- 选择分配给 GitLab 用户的策略之前，请查看[用户、组和策略](../iam/policies.md)。
- 参阅[控制台访问说明](/administration/console)，仅允许受信网络访问控制台。