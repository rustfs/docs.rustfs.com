---
title: "SGLang"
description: "使用 SGLang 直接从 RustFS 存储桶流式加载模型权重并提供 LLM 推理服务。"
---

本指南将高性能大语言模型推理框架 [SGLang](https://github.com/sgl-project/sglang) 接入 **RustFS** 作为模型权重存储。你将把模型上传至 RustFS 存储桶，让 SGLang 直接指向 `s3://` URI，在流式加载权重的同时对外提供兼容 OpenAI 的推理接口。整个流程已在纯 CPU 主机上基于 `lmsysorg/sglang:v0.5.22-xeon`（SGLang 0.5.22，CPU 引擎）和 `Qwen/Qwen2.5-0.5B-Instruct` 验证通过。

前置条件：已安装 Docker 以及一个小型 Hugging Face 模型。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Upload["aws s3 cp"] -->|"weights"| RustFS["RustFS :9000"]
	RustFS -->|"s3:// runai streamer"| SGLang["SGLang :30000"]
	Client["OpenAI SDK / curl"] -->|"completions"| SGLang
```

当 `--model-path` 指定为对象存储 URI 时，SGLang 会自动切换至 `runai_streamer` 加载格式：元数据文件（`config.json`、分词器）会先下载到本地缓存，权重张量则在引擎初始化时按需流式加载。存储桶始终保存模型的唯一权威副本，推理节点无需维护本地模型库。

:::note[CPU 镜像未内置 S3 流式加载器]

`xeon` CPU 镜像未预装 `runai-model-streamer-s3`，直接使用 `s3://` 模型路径启动会报错 `ImportError: S3 files module not found`。启动服务前需在容器内安装该依赖包——镜像中的虚拟环境由 `uv` 管理，未内置 `pip` 模块。

:::

## 1. 上传模型至 RustFS

从 Hugging Face 拉取模型文件并上传至存储桶（请替换所有连接占位符）：

```bash
docker run --rm -v "$PWD/models:/models" --entrypoint python3 \
  lmsysorg/sglang:v0.5.22-xeon -c \
  'from huggingface_hub import snapshot_download; snapshot_download("Qwen/Qwen2.5-0.5B-Instruct", local_dir="/models/qwen2.5-0.5b-instruct")'

aws s3 cp models/qwen2.5-0.5b-instruct \
  s3://my-bucket/sglang-models/qwen2.5-0.5b-instruct --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000 \
  --acl private
```

为后续命令导出凭证：

```bash
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
```

每个模型使用独立前缀即可让多个模型共用同一个存储桶。流式加载器仅支持读取 `.safetensors` 格式的权重文件。

## 2. 启动 SGLang 并指向存储桶

运行 CPU 镜像，先安装 S3 流式加载器，再指向存储桶 URI 启动服务：

```bash
docker run -d --name sglang -p 30000:30000 \
  -e AWS_ACCESS_KEY_ID \
  -e AWS_SECRET_ACCESS_KEY \
  -e AWS_DEFAULT_REGION \
  -e AWS_ENDPOINT_URL=http://<your-rustfs-endpoint>:9000 \
  --entrypoint bash lmsysorg/sglang:v0.5.22-xeon -c \
  'uv pip install -q runai-model-streamer-s3 && \
   python3 -m sglang.launch_server \
     --model-path s3://my-bucket/sglang-models/qwen2.5-0.5b-instruct \
     --served-model-name qwen2.5-0.5b-instruct \
     --host 0.0.0.0 --port 30000 \
     --device cpu --trust-remote-code \
     --disable-overlap-schedule \
     --mem-fraction-static 0.45'
```

`AWS_ENDPOINT_URL` 用于将流式加载器指向 RustFS，对自定义端点的请求默认采用路径式寻址。`--mem-fraction-static` 用于控制 CPU 后端上 KV cache 占用宿主机内存的比例——空闲内存充裕的主机可适当调高。查看日志等待服务启动完成：

```bash
docker logs -f sglang
```

```text
The server is fired up and ready to roll!
```

## 3. 运行推理

确认模型已就绪，然后发送兼容 OpenAI 的文本补全请求：

```bash
curl -s http://localhost:30000/v1/models
```

```json
{"object":"list","data":[{"id":"qwen2.5-0.5b-instruct","object":"model","owned_by":"sglang","root":"qwen2.5-0.5b-instruct","max_model_len":32768}]}
```

```bash
curl -s http://localhost:30000/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen2.5-0.5b-instruct","prompt":"RustFS is","max_tokens":16,"temperature":0}'
```

```json
{"object":"text_completion","model":"qwen2.5-0.5b-instruct","choices":[{"index":0,"text":" a file system for the Linux kernel that is designed to be used in embedded systems","finish_reason":"length"}],"usage":{"prompt_tokens":4,"total_tokens":20,"completion_tokens":16}}
```

![RustFS 控制台中存储的 SGLang 模型权重](./images/rustfs-sglang-models.png)

## 4. 停止或重置

保留存储桶中的对象并清理演示容器：

```bash
docker rm -f sglang
```

删除已存储的模型：

```bash
aws s3 rm s3://my-bucket/sglang-models --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `ImportError: S3 files module not found`

runai 流式加载器的 S3 后端缺失。按第 2 步所示，在启动服务前于容器内执行 `uv pip install runai-model-streamer-s3`。

### `pip: command not found` 或 `No module named pip`

镜像中的 `/opt/.venv` 由 `uv` 创建且未内置 `pip`。请使用 `uv pip install` 而不是 `pip install`。

### `Loaded weights leave no GPU memory for the KV cache`

`--mem-fraction-static` 相对于当前主机已加载的模型权重而言过小。报错信息会提示最低可行比例——请调大该值后重启服务（例如在 16 GB 内存主机上运行 0.5B 模型可设为 `0.45`）。

### 请求报签名或访问权限错误

确认服务容器内已设置全部四个环境变量：`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_DEFAULT_REGION`，以及包含协议前缀的 `AWS_ENDPOINT_URL`。

## 下一步

- 在启用更多推理部署场景前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [SGLang 文档](https://docs.sglang.io/)，在同一存储桶托管的模型库之上进一步配置张量并行、量化与更大规模的模型。
