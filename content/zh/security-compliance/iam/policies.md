---
title: "用户、组和策略"
description: "介绍 RustFS IAM 用户和组的管理、策略文档 JSON 格式、条件运算符和内置策略。"
---

本页介绍日常 IAM 管理：创建用户和组、附加策略以及编写自定义策略文档。

## 要求

使用有权管理相应用户、用户组或策略的账号登录。只授予完成操作所需的权限。

在 RustFS 主机上用 [`rc`](/operations/rc) 创建本地别名，按提示输入凭证。远程使用时，将两个地址换成部署环境的 HTTPS 地址，并将管理端口限制在受信网络内。

```bash
rc alias set local http://localhost:9000 --admin-endpoint http://localhost:9001
```

## 管理用户

在控制台的**用户**页面创建用户或更改已有用户的状态。用以下命令列出用户并检查账号详情，将 `alice` 替换为实际用户名。

```bash
rc admin user ls local
rc admin user info local alice
```

:::note

用户名（访问密钥）不得包含空格，也不能与根访问密钥相同。创建用户时必须提供秘密密钥。

:::

## 管理组

在**分组**页面创建用户组并选择成员。组内成员共享绑定到该组的策略。根账号和临时 STS 身份不能加入用户组。删除用户组前需先移除所有成员。

```bash
rc admin group ls local
rc admin group info local developers
```

## 附加策略

绑定前先查看策略内容。以下示例给 `alice` 追加 `readonly` 策略，再查看绑定关系。如需授权给用户组，将 `--user alice` 换成 `--group developers`。

```bash
rc admin policy info local readonly
rc admin policy attach local readonly --user alice
rc admin policy entities local
```

## 管理策略文档

在控制台的**策略**页面查看已有策略或用 JSON 文档创建策略。保存前核对下方示例中的操作和资源。以下命令可列出策略并查看从本地文件创建策略的用法。

```bash
rc admin policy ls local
rc admin policy create --help
```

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