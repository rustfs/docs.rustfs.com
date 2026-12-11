---
title: "vLLM"
description: "使用 vLLM 加载存放在 RustFS 中的模型权重并提供 LLM 推理服务。"
---

本指南将高吞吐 LLM 推理引擎 [vLLM](https://github.com/vllm-project/vllm) 接入 **RustFS** 作为模型权重存储。你将把模型上传至 RustFS 存储桶，通过 rclone 将存储桶挂载到 vLLM 宿主机，并对外提供兼容 OpenAI 的推理 API。整个流程已在纯 CPU 主机上基于 `vllm/vllm-openai-cpu`（vLLM 0.30.0）加载存放在 `rustfs/rustfs-x86-musl:v2.3.1` 存储桶中的 `facebook/opt-125m` 验证通过。

前置条件：已安装 Docker，且运行 vLLM 的宿主机已安装 rclone。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Upload["rclone copy"] -->|"weights"| RustFS["RustFS :9000"]
	RustFS -->|"rclone mount"| Mount["/mnt/vllm-models"]
	Mount -->|"weight load"| vLLM["vLLM :8000"]
	Client["OpenAI SDK / curl"] -->|"completions"| vLLM
```

存储桶保存模型的唯一权威副本。各推理节点以只读方式挂载存储桶，统一从 RustFS 拉取权重，避免各节点本地副本产生配置漂移。

:::note[为何使用 rclone 挂载]

vLLM 0.30 通过 RunAI model streamer 加载 `s3://` 模型路径，但该加载器在针对 RustFS 等自定义 S3 端点执行范围读取（ranged read）时目前存在异常（任何非零偏移量都会报错 `File access error`）。将存储桶挂载为文件系统是已验证可行的方案：模型权重保留在 RustFS 中，vLLM 则像读取本地文件一样访问它们。

:::

## 1. 上传模型至 RustFS

创建存储桶并上传模型权重（请替换所有连接占位符）：

```ini title="rclone.conf"
[rustfs]
type = s3
provider = Other
access_key_id = <your-access-key>
secret_access_key = <your-secret-key>
endpoint = http://<your-rustfs-endpoint>:9000
region = us-east-1
```

```bash
rc mb rustfs/vllm-models
rclone copy ./opt-125m rustfs:vllm-models/opt-125m --transfers 4
```

适用于任意标准 Hugging Face 目录结构——包含 `config.json`、分词器文件以及权重文件（`model.safetensors` 或 `pytorch_model.bin`）。每个模型使用独立前缀，即可让多个模型共用同一个存储桶。

## 2. 在 vLLM 宿主机上挂载存储桶

在运行 vLLM 的宿主机上使用 `--allow-other` 以只读方式挂载存储桶，使容器进程能够访问：

```bash
mkdir -p /mnt/vllm-models
rclone mount rustfs:vllm-models /mnt/vllm-models \
  --allow-other --daemon
ls /mnt/vllm-models/opt-125m/
```

```text
config.json  merges.txt  model.safetensors  tokenizer.json  vocab.json
```

## 3. 运行 vLLM

使用 CPU 镜像启动 vLLM，并指向挂载后的权重目录：

```bash
docker run -d --name vllm -p 8000:8000 --shm-size=2g \
  -v /mnt/vllm-models:/models:ro \
  vllm/vllm-openai-cpu:latest \
  --model /models/opt-125m --served-model-name opt-125m \
  --dtype float32 --max-model-len 256 --gpu-memory-utilization 0.15
```

vLLM 通过挂载点读取权重——容器本身保持无状态，模型权重持久保存在 RustFS 中。等待服务就绪：

```bash
curl -s http://localhost:8000/v1/models | head -c 200
```

```text
{"object":"list","data":[{"id":"opt-125m","object":"model","created":...,"root":"/models/opt-125m",...}]}
```

在 CPU 后端上，`--gpu-memory-utilization` 控制预留给 KV cache 的宿主机内存比例，内存较小的宿主机请适当调低。`--dtype float32` 用于匹配该模型在 CPU 注意力（attention）内核上支持的精度。

## 4. 运行推理

发送兼容 OpenAI 的文本补全请求：

```bash
curl -s http://localhost:8000/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "opt-125m", "prompt": "RustFS is", "max_tokens": 12, "temperature": 0}'
```

```json
{"id":"cmpl-...","object":"text_completion","model":"opt-125m",
 "choices":[{"index":0,"text":" a great tool for building your own server. It's a",
 "finish_reason":"length",...}]}
```

请求遵循标准 OpenAI API 格式，现有 Python 客户端无需修改代码：

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:8000/v1", api_key="EMPTY")
print(client.completions.create(
    model="opt-125m", prompt="RustFS is", max_tokens=12, temperature=0,
).choices[0].text)
```

![RustFS 控制台中存储的 vLLM 模型权重](./images/rustfs-vllm-models.png)

## 5. 停止或重置

保留存储桶中的对象，仅清理演示容器并卸载挂载点：

```bash
docker rm -f vllm
fusermount -u /mnt/vllm-models
```

删除已存储的模型：

```bash
rclone purge rustfs:vllm-models
```

## 故障排查

### `Cannot find any model weights with /models/...`

挂载点的目录缓存可能已过期，或权重文件尚未成功上传至存储桶。请重新运行 `rclone copy`，并在启动 vLLM 前通过挂载点执行 `ls` 确认文件可见。调试迭代期间可为挂载命令指定较短的 `--dir-cache-time`（例如 `10s`）。

### `Unsupported CPU attention configuration: head_dim=...`

vLLM 的 CPU 内核仅支持固定集合的注意力头维度（head_dim）。`hf-internal-testing/tiny-random-*` 这类微型测试模型往往采用非常规张量形状，会在请求阶段失败——请改用真实的小型模型，如 `facebook/opt-125m`。

### `Insufficient space in /dev/shm`

vLLM 的 CPU 引擎依赖共享内存交换张量。启动容器时请附加 `--shm-size=2g`（或 `--ipc=host`）。

### 服务器退出并报错 `Available memory on node 0 ... is less than desired CPU memory utilization`

默认的 KV cache 预留比例为系统内存的 90%。请使用 `--gpu-memory-utilization 0.15` 调低该比例（尽管参数名带有 GPU，但它在 CPU 后端同样作为内存占比生效）。

## 下一步

- 在部署更多推理方案前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [vLLM 文档](https://docs.vllm.ai/serving/openai_compatible_server.html)，在同一存储桶托管的模型库之上进一步配置对话模板（chat template）、张量并行与量化权重。
