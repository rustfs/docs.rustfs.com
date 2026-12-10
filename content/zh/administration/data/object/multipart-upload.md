---
title: "分片上传"
description: "通过分片上传传输大型对象、监控控制台上传任务，并使用 rc 验证已完成的对象。"
---

分片上传将单个对象拆分为多个独立上传的分片，再由服务端合并组装，适用于大对象上传、支持重试的传输，以及需要进度显示和取消控制的浏览器上传。

## 概述

S3 分片上传工作流包含三个必要阶段：

1. **CreateMultipartUpload**：初始化上传并返回上传 ID。
2. **UploadPart**：上传带编号的分片，并为每个分片返回 ETag。
3. **CompleteMultipartUpload**：按顺序提交分片编号及对应 ETag，合并生成最终对象。

使用 **AbortMultipartUpload** 中止未完成的上传，避免临时分片持续占用存储空间。

RustFS 接受从 `1` 到 `10000` 的分片编号。`ListParts` 和 `ListMultipartUploads` 每次响应最多返回 1,000 个条目，并通过标记分页。只有完成请求成功后，最终对象才会对外可见。

## 在控制台中上传

1. 登录 RustFS 控制台并打开目标存储桶。
2. 点击 **Upload File/Folder**。
3. 可按需输入 **Current Prefix**。
4. 点击 **Select File** 或 **Select Folder**，选择要上传的内容。
5. 核对文件名称与大小，然后点击 **Start Upload**。

![已选择大型文件的控制台上传对话框](./images/multipart-upload-console.png)

当前控制台上传对话框最多支持一次选择 10,000 个文件，单个文件上限显示为 512 GB。这些限制仅针对控制台上传；其他 S3 客户端的本地限制可能有所不同。

上传开始后，**Task Management** 会将任务归类为 Pending、Processing、Completed、Failed 和 Canceled 状态。每个处理中的任务均显示进度及 **Cancel** 操作。取消进行中的分片任务会中止当前分片请求，并将任务标记为已取消。

完成后刷新存储桶，确认对象大小与修改时间。

## 使用 rc

使用 `rc` 上传并验证对象：

```bash
rc object copy /path/to/hello.txt rustfs/my-bucket/hello.txt
rc object stat rustfs/my-bucket/hello.txt --json
```

:::note[rc 0.1.29 分片上传限制]

`rc 0.1.29` 暂不提供初始化、上传分片、完成、列出分片或中止分片上传的专用命令。经验证，20 MiB 的 `rc object copy` 仍使用单个 `PutObject` 请求而非分片上传。如需显式控制分片上传行为，请使用控制台或 S3 SDK，并用 `rc object stat` 验证最终对象。

:::

对于启用版本控制的存储桶，列出已完成分片上传所创建的对象版本：

```bash
rc bucket version list rustfs/my-bucket/hello.txt --json
```

在启用版本控制的存储桶中成功完成分片上传后，RustFS 会返回对应的版本 ID。

## S3 分片上传操作

使用支持以下标准操作的 S3 SDK：

| 阶段 | S3 操作 | 必需参数 |
| --- | --- | --- |
| 初始化 | `CreateMultipartUpload` | 存储桶、对象键、元数据、加密及可选的对象锁定设置。 |
| 上传 | `UploadPart` | 存储桶、对象键、上传 ID、分片编号与请求体；需保存返回的 ETag。 |
| 查询 | `ListParts` | 存储桶、对象键和上传 ID；必要时分页查询。 |
| 完成 | `CompleteMultipartUpload` | 按顺序排列的分片编号及其精确 ETag。 |
| 中止 | `AbortMultipartUpload` | 存储桶、对象键和上传 ID。 |
| 检索 | `ListMultipartUploads` | 存储桶和可选前缀；必要时分页查询。 |

切勿将上传 ID 复用于其他对象键。请按分片编号升序提交已完成的分片，并原样保留每个分片返回的 ETag。

## 验证

完成后：

```bash
rc object stat rustfs/my-bucket/hello.txt --json
rc object show rustfs/my-bucket/hello.txt > /tmp/hello-downloaded.txt
cmp /path/to/hello.txt /tmp/hello-downloaded.txt
```

确认 `size_bytes` 与本地文件一致且 `cmp` 成功退出。对于启用版本控制的存储桶，还需确认 `rc bucket version list` 返回了版本 ID。

## 故障排除

| 现象 | 检查项 |
| --- | --- |
| 上传一直处于 Processing | 检查浏览器网络连接并保持控制台标签页打开；连接中断时取消并重试。 |
| 分片请求失败 | 使用同一上传 ID 和分片编号重试该分片，并改用最新返回的 ETag。 |
| 完成操作提示分片无效 | 对照 `ListParts` 核实提交的分片编号、顺序与 ETag。 |
| 上传分片后对象不存在 | 必须发送 `CompleteMultipartUpload`；仅上传分片不会生成最终对象。 |
| 临时存储空间持续增长 | 列出未完成的分片上传并中止不再需要的任务。 |
| 对已锁定对象键执行完成操作失败 | 检查当前目标版本的对象锁定保留期或依法保留状态。 |

## 后续步骤

- [创建和检查对象](./creation.md)
- [管理对象版本](./versioning.md)
- [使用对象锁定保护对象](./object-lock.md)
