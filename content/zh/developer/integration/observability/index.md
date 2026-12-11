---
title: "可观测性集成"
description: "通过兼容 S3 的对象存储接口，将可观测性平台连接到 RustFS。"
---

对于支持兼容 S3 端点的可观测性平台，可将 **RustFS** 用作对象存储层。

## 平台

- [Fluentd](./fluentd.md)
- [GreptimeDB](./greptimedb.md)
- [OpenObserve](./openobserve.md)
- [OpenTelemetry](./opentelemetry.md)
- [Loki](./loki.md)
- [Tempo](./tempo.md)
- [Thanos](./thanos.md)
- [VictoriaMetrics](./victoriametrics.md)

请使用专用存储桶保存遥测数据，并确保所用凭证仅具备所需存储桶的操作权限。
