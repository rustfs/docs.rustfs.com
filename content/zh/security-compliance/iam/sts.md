---
title: "服务账户和 STS"
description: "介绍 RustFS 服务账户（派生访问密钥）以及通过 STS AssumeRole API 获取的临时凭证。"
---

RustFS 提供两种从现有身份派生凭证的机制：**服务账户**（由父用户拥有的长期访问密钥）和 **STS 临时凭证**（包含会话令牌的短期密钥）。

## 服务账户

服务账户是隶属于父 IAM 用户（或根账户）的访问密钥/秘密密钥对。它与普通密钥一样参与身份认证，但授权时沿用父身份的权限：

- **继承策略（默认）**：创建服务账户时若未指定策略，将继承父用户合并策略在请求时允许的全部权限。
- **会话绑定策略**：创建时若提供了策略文档，该策略会嵌入服务账户中；请求必须同时通过父用户策略和嵌入策略的允许检查。
- **过期时间**：可设置可选的过期时间戳（RFC 3339），到期后凭证自动失效。

服务账户不能调用 `AssumeRole`，也不能转换为普通 IAM 用户。

在控制台中，可通过 **Access Keys（访问密钥）** 页面管理服务账户，详见[访问密钥管理](./access-token.md)。管理 API 提供以下端点：

| 操作 | 方法和路径 | 说明 |
| --- | --- | --- |
| 创建服务账户 | `POST /rustfs/admin/v5/serviceAccounts` / `POST /rustfs/admin/v5/serviceAccounts:issue` | `parent` = `users/alice` |
| 列出服务账户 | `GET /rustfs/admin/v5/serviceAccounts?parent=users%2Falice` | 列出其他用户的账户需要 `admin:ListServiceAccounts`。 |
| 批量列出访问密钥 | `POST /rustfs/admin/v5/accessKeys:search` | `provider`, `principals`, `kind` |
| 服务账户详情 | `GET /rustfs/admin/v5/serviceAccounts/{key}` | 返回名称、描述、父身份、过期时间和会话策略（继承时返回 `impliedPolicy: true`）。 |
| 临时账户详情 | `GET /rustfs/admin/v5/temporaryAccounts/{key}` | 用于 STS 签发的密钥。 |
| 访问密钥详情 | `GET /rustfs/admin/v5/accessKeys/{key}` | 统一查询用户、服务账户和 STS 密钥。 |
| 更新服务账户 | `PATCH /rustfs/admin/v5/serviceAccounts/{key}?updateMask=displayName` / `POST /rustfs/admin/v5/serviceAccounts/{key}:rotateSecret` | PATCH `name`, `etag`, `displayName` |
| 删除服务账户 | `DELETE /rustfs/admin/v5/serviceAccounts/{key}?etag={etag}` | `etag` |

`POST /rustfs/admin/v5/serviceAccounts`

```json
{
  "parent": "users/alice",
  "accessKey": "myserviceaccount",
  "secretKey": "<secret-key>",
  "displayName": "ci-pipeline",
  "description": "Key used by CI",
  "expireTime": "2030-01-01T00:00:00Z"
}
```

:::note

创建时提供 `secretKey`。如需自动生成密钥对，调用 `:issue` 并传入 `parent`，省略两个密钥字段。不传 `policy` 时继承父账户策略。

:::

## STS 临时凭证

RustFS 在服务端根路径实现了兼容 AWS 的 STS 端点（使用表单编码参数的 `POST /`），支持以下两种操作：

- `AssumeRole`：面向现有 IAM 身份，使用 SigV4 签名。
- `AssumeRoleWithWebIdentity`：面向 OIDC 身份，直接通过 JWT 完成身份认证（请参阅[外部身份（OIDC）](../oidc/index.md)）。

### AssumeRole

请求必须由长期 IAM 凭证签名（AWS Signature V4），临时凭证和服务账户不能调用 `AssumeRole`。使用内置 IAM 授权时，RustFS 对普通 IAM 用户的 `sts:AssumeRole` 请求采用仅检查拒绝（deny-only）的模式：匹配的显式 `Deny` 会拒绝请求，但不要求单独的 `Allow`。用户必须至少具有一个适用的用户或组策略绑定，且所有绑定的策略名称都必须能解析到对应策略。

表单参数：

| 参数 | 必需 | 描述 |
| --- | --- | --- |
| `Action` | 是 | `AssumeRole`。 |
| `Version` | 是 | 必须为 `2011-06-15`。 |
| `DurationSeconds` | 否 | 凭证有效期（秒）。默认为 3600（1 小时）；值会被限制在 900（15 分钟）到 43200（12 小时）范围内。 |
| `Policy` | 否 | 进一步限制临时凭证的内联会话策略（JSON）。 |
| `RoleArn`, `RoleSessionName`, `ExternalId` | 否 | 为兼容 AWS 而接受。 |

示例：

```bash
curl -s -X POST "https://rustfs.example.com/" \
  --user "$ACCESS_KEY:$SECRET_KEY" \
  --aws-sigv4 "aws:amz:us-east-1:s3" \
  -d "Action=AssumeRole" \
  -d "Version=2011-06-15" \
  -d "DurationSeconds=3600"
```

响应是一个 XML `AssumeRoleResponse`，包含 `AccessKeyId`、`SecretAccessKey`、`SessionToken` 和 `Expiration`。后续 S3 请求需使用全部三个凭证值（会话令牌放在 `X-Amz-Security-Token` 中）。

临时凭证继承调用方的策略；凭证的 `parent` 是发起调用的访问密钥。如果提供了 `Policy` 参数，该参数会存储在会话中并作为额外限制应用。

### AssumeRoleWithWebIdentity

用于 OIDC 流程；由于直接使用身份提供商签发的 JWT 完成身份认证，无需 SigV4 签名：

| 参数 | 必需 | 描述 |
| --- | --- | --- |
| `Action` | 是 | `AssumeRoleWithWebIdentity`。 |
| `Version` | 是 | 必须为 `2011-06-15`。 |
| `WebIdentityToken` | 是 | 由已配置提供商签发的 OIDC ID 令牌。 |
| `DurationSeconds` | 否 | 默认值和 900–43200 范围限制与 `AssumeRole` 相同。 |
| `Policy` | 否 | 可选的内联会话策略。 |

RustFS 根据配置的提供商验证令牌（签名、签发者、受众、有效期），将令牌的 `groups`/`roles` 声明映射到 RustFS 策略名称；如果无法映射到任何策略或组，则拒绝请求。响应是 XML `AssumeRoleWithWebIdentityResponse`，包含相同的凭证字段以及 `SubjectFromWebIdentityToken`。

:::warning

请根据工作负载的实际需要，将 `DurationSeconds` 设置得尽可能短；泄露的临时凭证在过期前仍然有效。

:::
