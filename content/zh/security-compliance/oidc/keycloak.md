---
title: "Keycloak"
description: "将 Keycloak 配置为 OpenID Connect 身份提供商，实现 RustFS 控制台单点登录。"
---

RustFS 通过 OpenID Connect（OIDC）授权码流程与 **Keycloak** 集成。本页示例使用 RustFS 默认提供商 ID `default`。

## 概述

浏览器登录流程如下：

1. RustFS 发起包含 PKCE（Proof Key for Code Exchange，授权码交换证明）S256 质询的授权码请求。
2. Keycloak 验证用户身份，并携带 `code` 和 `state` 将浏览器重定向回 RustFS。
3. RustFS 向 Keycloak 令牌端点交换授权码。
4. RustFS 校验 ID 令牌的签名、签发者、受众、有效期和 nonce。
5. RustFS 将 ID 令牌声明值映射到本地 RustFS 身份与访问管理（IAM）策略，并为控制台会话签发临时凭证。

Keycloak 负责认证用户身份，RustFS 策略则负责授权 S3 操作和管理操作。RustFS 不使用 Keycloak Authorization Services 授权对象或控制台操作。

下文示例使用以下参数，请按实际环境替换主机名与客户端密钥：

| 设置 | 示例 |
| --- | --- |
| Keycloak realm | `rustfs` |
| Keycloak 签发者（issuer） | `https://keycloak.example.com/realms/rustfs` |
| Keycloak 客户端 ID | `rustfs-console` |

## 配置

### Keycloak 配置

#### 创建 realm 和客户端

1. 打开 Keycloak Admin Console，创建或选择 `rustfs` realm。
2. 打开 **Clients**，创建客户端 ID 为 `rustfs-console` 的 OpenID Connect 客户端。
3. 启用 **Client authentication** 和 **Standard flow**。
4. 禁用未使用的流程，包括 **Implicit flow**、**Direct access grants** 和 **Service accounts roles**。
5. **Valid redirect URIs** — 使用该控制台部署的运维人员提供的完整 HTTPS 重定向 URI。用户浏览器必须能访问这个地址。不要使用通配符。
6. 将 **Web origins** 设为受信的控制台来源，仅包含协议、主机和端口。
7. 将 **Proof Key for Code Exchange Code Challenge Method** 设置为 `S256`。
8. 保存客户端，并从 **Credentials** 复制其密钥。

RustFS 在令牌请求正文中提交客户端密钥。不要应用会禁用 `client_secret_post` 的 Keycloak 客户端策略。

#### 将 Keycloak 组映射到 RustFS 策略

RustFS 将 ID 令牌 `groups` 声明中的值映射到 RustFS 策略名称。创建与用户所需策略匹配的 Keycloak 组，例如 `consoleAdmin`、`readwrite` 或 `readonly`，然后将用户分配到这些组。

向专用客户端范围添加 **Group Membership** 映射器，并将其附加到 `rustfs-console`：

| 映射器字段 | 值 |
| --- | --- |
| Name | `rustfs-groups` |
| Token Claim Name | `groups` |
| Full group path | Off |
| Add to ID token | On |
| Add to access token | On |
| Add to userinfo | On |
| Multivalued | On |

保持禁用 **Full group path**。`/consoleAdmin` 这样的值与名为 `consoleAdmin` 的 RustFS 策略不匹配。

:::note[使用 Keycloak 角色]

如果使用 realm 或客户端角色而不是组，请添加一个角色映射器，输出扁平的顶层 `roles` 数组。RustFS 不解析 Keycloak 嵌套的 `realm_access.roles` 声明。

:::

### RustFS 配置

1. 在控制台打开**OIDC 配置**，选择**新增提供方**。如果已有 `default`，直接选中它。由环境变量管理的提供方在控制台中只读。
2. 新增时将**提供方 ID**设为 `default`。将**显示名称**设为 `Keycloak`，打开**已启用**。
3. 在**配置 URL**中填入发现文档地址，例如 `https://keycloak.example.com/realms/rustfs/.well-known/openid-configuration`。填写 Keycloak 提供的**客户端 ID**和**客户端密钥**。将**作用域**设为 `openid,profile,email`。
4. 关闭**使用动态重定向 URI**，将已在 Keycloak 登记的 URI 原样填入**重定向 URI**。
5. 将**分组声明**设为 `groups`，与上面的映射器一致。使用角色映射器时，将**角色声明**设为 `roles`。按用户映射权限时，将**角色策略**留空。
6. 选择**校验**。解决发现文档或证书错误后，选择**保存**。如果控制台提示需要重启，先重启 RustFS，再测试登录。

:::note[内网中的 Keycloak]

如果 Keycloak 解析到私网或回环 IP 地址，请在 RustFS 服务的环境变量 `RUSTFS_OUTBOUND_ALLOW_ORIGINS` 中添加它的源地址。例如，Docker 服务名为 `kc`、端口为 `8080` 时：

```ini
RUSTFS_OUTBOUND_ALLOW_ORIGINS="http://kc:8080"
```

使用 `scheme://host:port` 格式，不要包含 `/realms/rustfs` 等路径。多个源地址用逗号分隔；如果发现文档中的 `jwks_uri` 或 `token_endpoint` 使用其他内网源地址，也需要添加。修改后重启 RustFS。解析到公网 IP 的公共端点无需配置此白名单。

如果缺少必要的白名单配置，启动时的服务发现会失败，即使配置显示 `enabled: true`，该提供商也无法用于控制台登录和 STS。

:::

使用反向代理或负载均衡器时，请保留回调查询字符串，并将授权请求和回调请求路由到同一个 RustFS 节点。进行中的 OIDC `state` 位于该节点本地。

## 验证

在**OIDC 配置**中确认 `default` 已启用，并核对签发者地址是否与 `https://keycloak.example.com/realms/rustfs` 一致。也可用 `rc` 查看提供方配置。

以下示例使用 [`rc` 别名](/operations/rc) `local`，配置别名时用 `--admin-endpoint` 指定管理地址。

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### 测试控制台登录

在控制台登录页选择 **Keycloak**。

验证完整流程：

1. 浏览器重定向到 Keycloak。
2. 用户登录。
3. Keycloak 使用 `code` 和 `state` 重定向到 RustFS 回调 URL。
4. RustFS 验证 ID 令牌并创建控制台会话。
5. 控制台以从用户 `groups` 或 `roles` 声明映射的权限打开。

如果身份验证成功但访问被拒绝，请确认 ID 令牌包含扁平的 `groups` 或 `roles` 声明，并且每个值都与现有 RustFS 策略名称完全匹配。

## 后续步骤

- 分配 Keycloak 组之前，请查看[用户、组和策略](../iam/policies.md)。
- 参阅[控制台访问说明](/administration/console)，仅允许受信网络访问控制台。