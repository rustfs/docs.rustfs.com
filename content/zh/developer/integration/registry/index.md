---
title: "镜像仓库"
description: "通过兼容 S3 的对象存储接口将容器镜像仓库连接到 RustFS。"
---

对于支持兼容 S3 存储驱动的容器镜像仓库，可将 **RustFS** 用作其对象存储层。

## 镜像仓库

- [Harbor](./harbor.md)
- [Docker Registry](./docker-registry.md)

请将镜像制品保存在专用存储桶中，并确保所用凭证仅具备所需存储桶的操作权限。
