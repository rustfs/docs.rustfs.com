---
title: "AI"
description: "通过兼容 S3 的对象存储接口，将 AI 平台接入 RustFS。"
---

将 **RustFS** 用作 AI 与机器学习平台的对象存储层，适配支持兼容 S3 端点的各类框架与工具。

## 平台

- [MLflow](./mlflow.md)
- [Ray](./ray.md)
- [vLLM](./vllm.md)

请使用专用存储桶存放训练数据集与检查点，并为访问凭证仅授予必需的存储桶操作权限。
