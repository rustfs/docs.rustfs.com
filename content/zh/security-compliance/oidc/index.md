---
title: "OIDC"
description: "了解 RustFS 如何使用 OpenID Connect 提供商实现控制台单点登录。"
---

RustFS 支持通过 OpenID Connect（OIDC）实现控制台单点登录。本页概述 OIDC 身份认证流程和提供商前置要求，并提供具体身份提供商的配置指南。

## OIDC 的工作原理

RustFS 采用支持 PKCE（Proof Key for Code Exchange，授权码交换证明）的 OIDC 授权码流程：

1. RustFS 发起包含 S256 PKCE 质询的授权请求。
2. 身份提供商验证用户身份，并将授权码返回至 RustFS 回调 URL。
3. RustFS 向提供商的令牌端点交换授权码。
4. RustFS 校验 ID 令牌的签名、签发者、受众、有效期和 nonce。
5. RustFS 将配置的令牌声明映射到本地身份与访问管理（IAM）策略，并签发临时凭证以建立控制台会话。

身份提供商负责认证用户身份，RustFS 策略则负责授权 S3 操作和管理操作。

## 提供商要求

配置身份提供商前，请准备：

- OIDC 发现 URL，用于公开授权端点、令牌端点和 JSON Web 密钥集（JWKS）端点。
- 机密客户端，支持授权码流程、S256 PKCE，以及在令牌请求正文中提交客户端密钥的身份认证方式。
- 精确的回调 URL，格式为 `https://<rustfs-host>/rustfs/admin/auth/v5/oidc/callback/<provider-id>`。
- RustFS 控制台的公网 HTTPS 源地址。
- 扁平结构的组或角色声明，其取值与现有 RustFS 策略名称匹配。

请为 RustFS 配置专用客户端，并遵循最小权限原则，仅向每个身份授予所需策略。

## 提供商指南

- [配置 Keycloak](/security-compliance/oidc/keycloak)，将其用作 RustFS 控制台的 OIDC 提供商。
- [配置 GitLab](/security-compliance/oidc/gitlab)，将其用作 RustFS 控制台的 OIDC 提供商。

## 后续步骤

- 映射身份提供商声明之前，请查看[用户、组和策略](/security-compliance/iam/policies)。
- 公开登录端点之前，请查看[控制台安全说明](/administration/console)。
