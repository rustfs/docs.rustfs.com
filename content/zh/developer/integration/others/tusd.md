---
title: "tusd"
description: "使用 tusd 服务器的 S3 后端，将断点续传上传写入 RustFS。"
---

本指南将 tus 断点续传协议的官方参考实现 [tusd](https://github.com/tus/tusd) 连接到 **RustFS** 作为 S3 存储后端。你将针对 RustFS 存储桶运行 tusd，通过 tus 协议创建上传、分两片发送文件（中间模拟中断）、从服务器上报的偏移量续传，并验证存储桶中组装完成的对象。整个流程使用 `tusproject/tusd:v2.10.1` 对 `rustfs/rustfs-x86-musl:v2.3.1` 验证通过。

你需要安装 Docker，或准备好本地 tusd 二进制文件。本部署用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Client["tus client"] -->|"POST / PATCH / HEAD"| tusd["tusd :8080"]
	tusd -->|"multipart upload"| RustFS["RustFS :9000"]
```

tusd 将每个进行中的上传以 S3 分片上传的形式存入存储桶。断线后的客户端使用 `HEAD` 查询已提交的偏移量并从断点续传——已收到的数据不会重复传输。

## 1. 运行 tusd

创建存储桶并以 S3 后端启动 tusd，替换全部连接占位符。虽然 RustFS 会忽略 region，但 AWS SDK 环境仍要求设置该参数：

```bash
rc mb rustfs/tus-uploads

docker run -d --name tusd --network oo-rustfs_default -p 8080:8080 \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -e AWS_REGION=us-east-1 \
  tusproject/tusd:latest \
  -s3-bucket tus-uploads \
  -s3-endpoint http://<your-rustfs-endpoint>:9000
```

检查服务健康：

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8080/health
```

```text
200
```

## 2. 创建上传

创建一个 6 MiB 的上传并读取 `Location` 头：

```bash
curl -s -D - -o /dev/null -X POST http://localhost:8080/files/ \
  -H "Upload-Length: 6291456" -H "Tus-Resumable: 1.0.0" \
  | grep -i "^Location:"
```

```text
Location: http://localhost:8080/files/b7338250daa9...+NGVmNDRhZjEt...
```

上传 URL 包含文件 ID 和消息认证标签。后续发送请求前需去掉协议与主机部分（服务器会原样回显请求中的 `Host`，该地址未必对后续客户端可达）。

## 3. 分片上传并模拟中断

先发送前 2.5 MB 然后中断——以此模拟移动客户端断网场景：

```bash
head -c 2500000 demo.bin > part1.bin

curl -s -o /dev/null -w "%{http_code}\n" -X PATCH "http://localhost:8080${LOC}" \
  -H "Upload-Offset: 0" -H "Tus-Resumable: 1.0.0" \
  -H "Content-Type: application/offset+octet-stream" \
  --data-binary @part1.bin
```

```text
204
```

向服务器查询它实际收到了多少——这就是断点续传的核心：

```bash
curl -s -X HEAD "http://localhost:8080${LOC}" \
  -H "Tus-Resumable: 1.0.0" -D - -o /dev/null | grep -i upload-offset
```

```text
Upload-Offset: 2500000
```

## 4. 续传并完成

从偏移量 2500000 继续发送剩余字节：

```bash
tail -c 3791456 demo.bin > part2.bin

curl -s -o /dev/null -w "%{http_code}\n" -X PATCH "http://localhost:8080${LOC}" \
  -H "Upload-Offset: 2500000" -H "Tus-Resumable: 1.0.0" \
  -H "Content-Type: application/offset+octet-stream" \
  --data-binary @part2.bin
```

```text
204
```

通过 tusd 下载完成的文件，并与源文件比对校验和：

```bash
curl -s -o download.bin "http://localhost:8080${LOC}"
sha1sum demo.bin download.bin
```

```text
d9016032ced6c7515b67a0c556e006c4b25a5858  demo.bin
d9016032ced6c7515b67a0c556e006c4b25a5858  download.bin
```

## 5. 验证 RustFS 中的对象

列出存储桶内容：

```bash
rc ls rustfs/tus-uploads/ -r
```

存储桶中存放着组装完成的对象，以及每个上传任务（无论进行中还是已完成）对应的 `.info` 元数据文件：

```text
b7338250daa9a1a79c1343502b57b28f       6 MiB
b7338250daa9a1a79c1343502b57b28f.info  378 B
```

对象键即上传 ID，对象内容与上传文件逐字节一致——因此任何 S3 客户端都能直接从存储桶中读取已完成的上传。

![存储在 RustFS 控制台中的 tus 上传](./images/rustfs-tus-uploads.png)

## 6. 停止或重置

仅移除服务容器、保留存储桶内对象：

```bash
docker rm -f tusd
```

删除已存储的上传：

```bash
rc rm rustfs/tus-uploads/ --recursive --force
```

## 故障排查

### `CreateMultipartUpload ... A region must be set when sending requests to S3`

tusd 从 AWS 环境构建 S3 客户端，端点解析必须提供 region。在凭证之外导出 `AWS_REGION=us-east-1`，如第 1 步所示。

### `PATCH` 返回 `404` 或连到了错误的主机

`Location` URL 回显的是创建请求的 `Host` 头。当客户端与服务器使用不同主机名（例如容器名与宿主机映射端口不同）时，应去掉 URL 中的协议与主机部分，将路径发往客户端可达的地址。

### 服务器重启后上传消失了

S3 后端将 `.info` 文件保存在存储桶中，上传任务可跨重启持久化。如果清理任务清空了存储桶，元数据将会丢失——请保护 `tus-uploads` 前缀，避免被清理任务删除。

## 后续步骤

- 在启用更多 tusd 后端前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 使用[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参阅 [tus 协议文档](https://tus.io/protocols/resumable-upload)，了解 tusd 在核心协议之上支持的 creation-with-upload、termination 与 checksum 扩展。
