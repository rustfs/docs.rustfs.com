---
title: "备份"
description: "通过兼容 S3 的对象存储接口，将备份工具接入 RustFS。"
---

**RustFS** 可作为各类支持兼容 S3 协议备份工具的对象存储后端，用于存放备份仓库数据。

## 系统

- [Restic](./restic.md)
- [Velero](./velero.md)
- [Kopia](./kopia.md)
- [Longhorn](./longhorn.md)
- [Veeam](./veeam.md)

请将备份作业存放在专用存储桶和独立前缀中，并为访问凭证仅授予必需的存储桶操作权限。