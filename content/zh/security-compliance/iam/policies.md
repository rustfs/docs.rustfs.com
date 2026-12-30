---
title: "用户、组和策略"
description: "介绍 RustFS IAM 用户和组的管理、策略文档 JSON 格式、条件运算符和内置策略。"
---

本页介绍日常 IAM 管理：创建用户和组、附加策略以及编写自定义策略文档。

## 要求

- 使用 RustFS 管理命令之前，请安装 [`rc`](/operations/rc)。
- 使用允许相应 `admin:*` 操作的凭证配置别名。

## 管理用户

可以通过控制台（左侧导航栏的 **Identity（身份）** 区域）、`rc admin` 或管理 REST API 管理用户。原生管理端点使用 `/rustfs/admin/v5` 前缀，请求必须由策略允许相应 `admin:*` 操作的凭证签名（AWS Signature V4）。

| 操作 | 方法和路径 | 说明 |
| --- | --- | --- |
| 创建/更新用户 | `POST /rustfs/admin/v5/users?userId={user}` / `POST /rustfs/admin/v5/users/{user}:resetSecret` | `{"secretKey":"<secret>"}` / `{"newSecretKey":"<secret>","etag":"<etag>"}` |
| 列出用户 | `GET /rustfs/admin/v5/users` | 需要 `admin:ListUsers`。 |
| 用户详情 | `GET /rustfs/admin/v5/users/{user}` | 需要 `admin:GetUser`。 |
| 启用/禁用用户 | `POST /rustfs/admin/v5/users/{user}:enable` / `POST /rustfs/admin/v5/users/{user}:disable` | `{"etag":"<etag>"}` · 不能更改发起调用的凭证状态。 |
| 删除用户 | `DELETE /rustfs/admin/v5/users/{user}?etag={etag}` | 需要 `admin:DeleteUser`。 |
| 导出 IAM 数据 | `POST /rustfs/admin/v5/iamExports` | `include` → `Operation` |
| 导入 IAM 数据 | `POST /rustfs/admin/v5/iamImports` | `upload`, `validateOnly`, `planId` → `Operation` |

:::note

用户名（访问密钥）不得包含空格，也不能与根访问密钥相同。创建用户时必须提供秘密密钥。

:::

## 管理组

组用于将多个用户归为一组，从而通过一次策略绑定覆盖所有成员。使用以下端点管理组成员关系和状态（控制台的 **Identity** 区域提供等效操作）：

| 操作 | 方法和路径 | 说明 |
| --- | --- | --- |
| 列出组 | `GET /rustfs/admin/v5/groups` | 需要 `admin:ListGroups`。 |
| 组详情 | `GET /rustfs/admin/v5/groups/{group}` | 需要 `admin:GetGroup`。 |
| 添加/移除成员 | `POST /rustfs/admin/v5/groups?groupId={group}` / `POST /rustfs/admin/v5/groups/{group}:addMembers` / `POST /rustfs/admin/v5/groups/{group}:removeMembers` | `members` · `etag` (`addMembers`, `removeMembers`) |
| 启用/禁用组 | `POST /rustfs/admin/v5/groups/{group}:enable` / `POST /rustfs/admin/v5/groups/{group}:disable` | `{"etag":"<etag>"}` · 需要 `admin:EnableGroup` / `admin:DisableGroup`。 |
| 删除组 | `DELETE /rustfs/admin/v5/groups/{group}?etag={etag}` | 组中仍有成员时会失败。 |

成员关系更新正文：

```json
{
  "etag": "<etag>",
  "members": ["users/alice", "users/bob"]
}
```

修改成员前先读取当前组的 `etag`。临时用户和根账户不能加入组。

## 附加策略

策略绑定将具名策略关联到用户或组：

| 操作 | 方法和路径 | 说明 |
| --- | --- | --- |
| 为用户或组设置策略 | `POST /rustfs/admin/v5/policyBindings:replace` | `principal`, `policies`, `etag` |
| 附加策略 | `POST /rustfs/admin/v5/policyBindings:attach` | `{"principal":"users/alice","policies":["policies/readonly"],"etag":"<etag>"}` |
| 解绑策略 | `POST /rustfs/admin/v5/policyBindings:detach` | `principal`, `policies`, `etag` |
| 列出策略绑定 | `POST /rustfs/admin/v5/policyBindings:search` | 显示哪些用户/组绑定了哪些策略。 |

## 管理策略文档

| 操作 | 方法和路径 | 说明 |
| --- | --- | --- |
| 列出策略 | `GET /rustfs/admin/v5/policies` | 查看详情需要 `admin:GetPolicy` 范围。 |
| 策略详情 | `GET /rustfs/admin/v5/policies/{policy}` | 返回 JSON 文档。 |
| 创建/替换策略 | `POST /rustfs/admin/v5/policies?policyId={policy}` / `PATCH /rustfs/admin/v5/policies/{policy}?updateMask=document` | `document` · PATCH `name`, `etag`, `document` |
| 删除策略 | `DELETE /rustfs/admin/v5/policies/{policy}?etag={etag}` | 需要 `admin:DeletePolicy`。 |

## 策略文档格式 [#policy-document-format]

策略文档是一个包含 `Version` 和 `Statement` 字段的 JSON 对象。`Version` 唯一可接受的值是 `2012-10-17`。

每条语句支持以下字段：

| 字段 | 必需 | 描述 |
| --- | --- | --- |
| `Sid` | 否 | 语句标识符。 |
| `Effect` | 是 | `Allow` 或 `Deny`。 |
| `Action` | 是（或使用 `NotAction`） | 操作名称，允许使用通配符（例如 `s3:Get*`）。 |
| `NotAction` | 否 | 匹配除列出操作之外的所有操作。 |
| `Resource` | S3 操作需要（或使用 `NotResource`） | ARN 格式为 `arn:aws:s3:::bucket` 或 `arn:aws:s3:::bucket/prefix/*`。 |
| `NotResource` | 否 | 匹配除列出资源之外的所有资源。 |
| `Condition` | 否 | 以上下文值为键的条件运算符。 |

操作名称按命名空间划分：对象/存储桶操作使用 `s3:*`（例如 `s3:GetObject`、`s3:PutObject`、`s3:DeleteObject`、`s3:ListBucket`、`s3:GetBucketLocation`、`s3:ListAllMyBuckets`），管理操作使用 `admin:*`，STS 使用 `sts:AssumeRole`，密钥管理使用 `kms:*`。

支持的条件运算符包括：`StringEquals`、`StringNotEquals`、`StringEqualsIgnoreCase`、`StringNotEqualsIgnoreCase`、`StringLike`、`StringNotLike`、`ArnEquals`、`ArnNotEquals`、`ArnLike`、`ArnNotLike`、`BinaryEquals`、`IpAddress`、`NotIpAddress`、`Null`、`Bool`、`NumericEquals`、`NumericNotEquals`、`NumericLessThan`、`NumericLessThanEquals`、`NumericGreaterThan`、`NumericGreaterThanEquals`、`DateEquals`、`DateNotEquals`、`DateLessThan`、`DateLessThanEquals`、`DateGreaterThan` 和 `DateGreaterThanEquals`。任何运算符都可以添加 `IfExists` 后缀（引用的上下文键不存在时，条件通过）。

### 示例：对单个存储桶的只读访问

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::reports"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::reports/*"]
    }
  ]
}
```

### 示例：限制到前缀的读写访问

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": ["arn:aws:s3:::app-data"],
      "Condition": {
        "StringLike": {
          "s3:prefix": ["tenant-42/*"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": ["arn:aws:s3:::app-data/tenant-42/*"]
    }
  ]
}
```

### 示例：完全访问但禁止删除

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:*"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    },
    {
      "Effect": "Deny",
      "Action": ["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:DeleteBucket"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    }
  ]
}
```

:::note

显式 `Deny` 始终覆盖 `Allow`，因此即使 `s3:*` 与删除操作匹配，第二条语句仍然优先。请参阅[评估语义](./index.md#policy-evaluation-semantics)。

:::

## 内置策略

RustFS 内置了 5 个预定义策略，无需预先创建即可直接附加：

| 策略 | 授予的权限 |
| --- | --- |
| `readwrite` | 对所有资源执行所有 S3 操作（`s3:*`），以及 `sts:AssumeRole`。 |
| `readonly` | 对所有资源执行 `s3:GetBucketLocation`、`s3:GetObject` 和 `s3:GetBucketQuota`，以及 `sts:AssumeRole`。 |
| `writeonly` | 对所有资源执行 `s3:PutObject`，以及 `sts:AssumeRole`。 |
| `diagnostics` | 诊断管理操作（`admin:Profiling`、`admin:ServerTrace`、`admin:ConsoleLog`、`admin:ServerInfo`、`admin:TopLocksInfo`、`admin:OBDInfo`、`admin:Prometheus`、`admin:BandwidthMonitor`），以及 `sts:AssumeRole`。 |
| `consoleAdmin` | 所有管理操作（`admin:*`）、所有 KMS 操作（`kms:*`）、所有 S3 操作（`s3:*`），以及 `sts:AssumeRole`。 |

:::warning

内置 `readonly` 策略不包含 `s3:ListBucket` 或 `s3:ListAllMyBuckets`。其中的 `s3:GetBucketLocation` 权限允许查看存储桶名称，`s3:GetObject` 权限允许按已知对象键读取对象。如需列出存储桶内的对象，请创建自定义策略并授予该存储桶的 `s3:ListBucket` 权限。

:::
