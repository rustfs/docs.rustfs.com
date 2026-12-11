---
title: "创建对象"
description: "使用 RustFS 控制台、rc 或 S3 API 上传对象。"
---

对象是 RustFS 中存储在指定对象键下的数据及其元数据的统称。本指南介绍如何创建（上传）对象。

## 要求

- 已运行的 RustFS 实例（参阅[安装指南](../../../installation/index.md)）。
- 已安装 [`rc`](/operations/rc)，并为命令行工作流配置了别名。
- 目标存储桶。参阅[创建存储桶](../bucket/creation.md)先创建一个存储桶。

## 创建对象

### 使用 RustFS 控制台

1. 登录 RustFS 控制台。
2. 选择目标存储桶。
3. 在存储桶页面右上角，选择 **New Directory**、**New File** 或 **Upload File/Folder**。
4. 如需从本地上传文件，点击 **Upload File/Folder**，选择目标文件后点击 **Start Upload**。

![通过控制台上传对象](images/upload_file_from_ui.png)

点击对象可查看其详细信息。

![对象详细信息](images/object_details_info.png)

### 使用 `rc`

有关安装和别名配置，请参阅 [`rc` 指南](/operations/rc)。

上传本地文件为对象：

```bash
rc object copy /path/to/hello.txt rustfs/my-bucket/hello.txt
rc object list rustfs/my-bucket
```

在 RustFS 控制台中确认上传结果。

### 使用 API

通过 API 上传对象：

```http
PUT /{bucketName}/{objectName} HTTP/1.1
```

S3 请求必须使用 AWS Signature V4 签名，因此请使用 S3 客户端，不要手动构造请求头。为访问密钥配置 [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) 后，运行：

```bash
aws s3api put-object \
  --bucket bucket-creation-by-api \
  --key hello.txt \
  --body /path/to/hello.txt \
  --endpoint-url http://localhost:9000
```

在 RustFS 控制台中确认上传结果。

## 删除对象

请参阅[删除对象](./deletion.md)。

使用以下 S3 API 删除对象：

```http
DELETE /{bucketName}/{objectName} HTTP/1.1
```

请求示例：

```bash
aws s3api delete-object \
  --bucket bucket-creation-by-api \
  --key hello.txt \
  --endpoint-url http://localhost:9000
```

在 RustFS 控制台中确认该对象已移除。
