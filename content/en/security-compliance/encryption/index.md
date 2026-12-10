---
title: "Data Encryption"
description: "Choose and configure server-side encryption and key management for RustFS."
---

RustFS provides server-side encryption options for data stored in the object storage service. Use this section to choose the key-management model that matches your security requirements.

## Encryption options

- [SSE-S3](./sse-s.md) covers server-managed server-side encryption with the S3 `AES256` mode.
- [SSE-C](./sse-c.md) covers server-side encryption with customer-provided keys.
- [SSE-KMS](./kms.md) covers Local, Vault KV2, and Vault Transit key-management backends.
- [OpenBao](./openbao.md) covers deploying OpenBao as an external KMS through the Vault Transit backend.

For all KMS flags and environment variables, see the [CLI reference](/reference/cli) and [environment variable reference](/reference/environment-variables).