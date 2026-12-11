---
title: "删除 RustFS 存储桶"
description: "使用 RustFS 控制台、rc 或 S3 API 删除存储桶。"
---

本指南介绍如何使用 RustFS 控制台、`rc` 或 S3 API 删除存储桶。

## 要求

- 使用命令行工作流前，请安装并配置 [`rc`](/operations/rc)。
- 删除目标存储桶前请先清空其中对象；仅在确认待删除对象后才使用 `--force`。

:::warning[删除操作不可撤销]

删除存储桶不可撤销，可能导致依赖该存储桶的应用中断。操作前请务必备份重要数据。

:::

## 使用 RustFS 控制台

1. 登录 RustFS 控制台。
2. 在首页选择要删除的存储桶。
3. 在最右侧点击 **Delete（删除）** 按钮。
4. 在弹出对话框中点击 **Confirm（确认）**，完成存储桶删除。

![删除存储桶](images/bucket-deletion-on-ui.png)

## 使用 `rc`

有关安装和别名配置，请参阅 [`rc` 指南](/operations/rc)。

删除存储桶：

```bash
rc bucket remove rustfs/my-bucket
```

```text
✓ Bucket 'rustfs/my-bucket' removed successfully.
```

## 使用 API

通过 API 删除存储桶：

```http
DELETE /{bucketName} HTTP/1.1
```

S3 请求必须使用 AWS Signature V4 签名，因此请使用 S3 客户端，不要手动构造请求头。为访问密钥配置 [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) 后，运行：

```bash
aws s3api delete-bucket \
  --bucket bucket-creation-by-api \
  --endpoint-url http://localhost:9000
```

在 RustFS 控制台中确认存储桶已删除。