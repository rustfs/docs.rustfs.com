---
title: "数据加密"
description: "查阅经过验证的 RustFS 服务端加密和密钥管理参考资料。"
---

RustFS 为对象存储数据提供多种服务端加密选项。请根据安全与合规要求，在本节中选择合适的密钥管理模型。

## 加密选项

- [SSE-S3](./sse-s.md)：介绍采用 S3 `AES256` 模式、由服务端托管密钥的加密方案。
- [SSE-C](./sse-c.md)：介绍由客户端提供密钥的服务端加密方案。
- [SSE-KMS](./kms.md)：介绍 Local、Vault KV2 和 Vault Transit 密钥管理后端。

有关当前已验证的 KMS 配置项，请参阅 [CLI 参考](/reference/cli)和[环境变量参考](/reference/environment-variables)。