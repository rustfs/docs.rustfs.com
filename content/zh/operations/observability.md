---
title: "RustFS 可观测性"
description: "介绍 RustFS 遥测数据导出、监控集成、指标名称与标签、告警建议及日志采集。"
---

## RustFS 如何导出遥测数据

RustFS 通过 OTLP（OpenTelemetry Protocol）**推送**指标、链路追踪和日志。它**不提供**原生 Prometheus `/metrics` 抓取端点，端口 9000 和 9001 上也没有提供 Prometheus 文本格式的 HTTP 路由。要将 RustFS 指标导入 Prometheus，必须运行 OpenTelemetry Collector，由其接收 RustFS 的 OTLP 数据并以 Prometheus 格式重新暴露：

```text
RustFS (RUSTFS_OBS_ENDPOINT) --OTLP--> OpenTelemetry Collector --> Prometheus --> Grafana
                                                              \--> Loki (logs)
                                                              \--> Tempo / Jaeger (traces)
```

使用以下配置将 RustFS 指向 Collector：

```bash
# OTLP over HTTP (the Collector's default HTTP receiver port is 4318; gRPC is 4317)
RUSTFS_OBS_ENDPOINT=http://otel-collector:4318
```

相关环境变量（均在服务器配置中定义）：

| 变量 | 用途 |
| --- | --- |
| `RUSTFS_OBS_ENDPOINT` | 链路追踪、指标和日志的基础 OTLP 端点 |
| `RUSTFS_OBS_TRACE_ENDPOINT` / `RUSTFS_OBS_METRIC_ENDPOINT` / `RUSTFS_OBS_LOG_ENDPOINT` | 各信号的独立端点覆盖值 |
| `RUSTFS_OBS_METRICS_EXPORT_ENABLED` / `RUSTFS_OBS_TRACES_EXPORT_ENABLED` / `RUSTFS_OBS_LOGS_EXPORT_ENABLED` | 按信号类型开关导出 |
| `RUSTFS_OBS_METER_INTERVAL` | 指标导出间隔 |
| `RUSTFS_OBS_SERVICE_NAME` / `RUSTFS_OBS_ENVIRONMENT` | 附加到导出遥测数据的资源属性 |
| `RUSTFS_OBS_LOGGER_LEVEL` | 日志级别（例如 `info`） |

## 参考部署（Docker Compose 可观测性 Profile）

上游 `rustfs/rustfs` 仓库在 `docker-compose.yml` 的 `observability` profile 中提供了完整的参考监控栈：**otel-collector**、**Prometheus**、**Grafana**、**Loki**（日志）、**Tempo** 和 **Jaeger**（链路追踪）。其 Collector 配置在 4317（gRPC）和 4318（HTTP）端口接收 OTLP 数据，并在 `8889` 端口向 Prometheus 重新暴露指标：

```yaml
# OpenTelemetry Collector (excerpt from the upstream reference config)
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318
exporters:
  prometheus:
    endpoint: "0.0.0.0:8889"
service:
  pipelines:
    metrics:
      receivers: [otlp]
      exporters: [prometheus]
```

随后 Prometheus 抓取 Collector，而不是 RustFS：

```yaml
# prometheus.yml (excerpt)
scrape_configs:
  - job_name: "rustfs-app-metrics"
    static_configs:
      - targets: ["otel-collector:8889"]   # RustFS application metrics
  - job_name: "otel-collector"
    static_configs:
      - targets: ["otel-collector:8888"]   # Collector self-metrics
```

:::note

如果 Prometheus 中没有 `rustfs_*` 序列，请依次检查：是否在每个节点上设置了 `RUSTFS_OBS_ENDPOINT`、节点能否访问 Collector，以及 Prometheus 是否正在抓取 Collector 的 `8889` 导出端口。

:::

## 指标参考

以下每个指标名称均已对照服务端源码验证。列表涵盖通过 OTLP 导出的运维核心子集，略去了内部及实验性埋点；后续版本可能新增此处未列出的指标。标签集为埋点上报时附带的标签，Collector 和 Prometheus 可能额外附加 `service_name` 和实例等资源标签。

### 就绪状态和进程

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_start_total` | counter | — | 进程启动次数；速率升高表示发生重启循环 |
| `rustfs_runtime_readiness_ready` | gauge | — | 节点完全就绪时为 `1`，降级时为 `0` |
| `rustfs_runtime_readiness_degraded_total` | counter | `reason` | 按 `degradedReasons` 值（例如 `storage_quorum_unavailable`）统计的降级就绪判定次数 |

### 扫描器

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_scanner_objects_scanned_total` | counter | — | 后台扫描器访问的对象数 |
| `rustfs_scanner_directories_scanned_total` | counter | — | 已访问目录数 |
| `rustfs_scanner_buckets_scanned_total` | counter | `result`, `bucket`, `disk` | 按结果（`success` / `error` / `partial`）统计完成的存储桶/磁盘扫描数 |
| `rustfs_scanner_cycles_total` | counter | `result` | 已完成扫描周期数（`success` / `error` / `partial` / `unknown`） |
| `rustfs_scanner_cycle_duration_seconds` | gauge | — | 上次完成扫描周期的耗时 |
| `rustfs_scanner_bucket_drive_duration_seconds` | histogram | `bucket`, `disk` | 扫描单块磁盘上单个存储桶的耗时 |
| `rustfs_scanner_leader_lock_total` | counter | `state` | 扫描器主节点锁获取事件 |
| `rustfs_scanner_inline_heal_total` | counter | — | 扫描器直接加入修复队列的对象数 |
| `rustfs_scanner_cache_save_duration_seconds` | histogram | `cache` | 持久化容量统计缓存的耗时 |
| `rustfs_scanner_set_scan_concurrency_limit` | gauge | — | 当前每集合扫描并发上限 |
| `rustfs_scanner_disk_scan_concurrency_limit` | gauge | `pool`, `set` | 当前每磁盘扫描并发上限 |

### 修复

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_heal_task_running` | gauge | `type`, `set` | 每个纠删码集合当前运行中的修复任务数 |
| `rustfs_heal_task_start_total` | counter | `type`, `set` | 已启动的修复任务数 |
| `rustfs_heal_queue_delay_seconds` | histogram | `type`, `set` | 修复任务启动前的排队时长 |
| `rustfs_heal_admission_total` | counter | `source`, `result`, `reason`, `context` | 修复准入决策（接受/拒绝及原因） |
| `rustfs_heal_mainline_throttle_total` | counter | `source`, `result`, `reason` | 为保护前台流量而限流的后台修复次数 |
| `rustfs_heal_scheduler_skip_total` | counter | `reason`, `set` | 跳过修复调度次数（例如达到每集合上限） |
| `rustfs_heal_page_concurrency_current` | gauge | — | 当前页面级修复并发数 |
| `rustfs_heal_candidate_enqueue_total` | counter | — | 扫描器入队的待修复候选项数 |
| `rustfs_heal_candidate_merge_total` | counter | — | 与已有队列条目合并的候选项数 |
| `rustfs_heal_candidate_drop_total` | counter | — | 已丢弃的候选项数 |
| `rustfs_heal_candidate_priority_reject_total` | counter | — | 被优先级策略拒绝的候选项数 |
| `rustfs_heal_read_repair_dedup_total` | counter | `reason` | 已去重的读取路径修复请求数 |

### API / IO 路径

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_io_get_object_request_duration_seconds` | histogram | `status` | 端到端 GetObject 延迟 |
| `rustfs_io_get_object_stage_duration_seconds` | histogram | `path`, `stage` | 按内部阶段细分的 GetObject 延迟 |
| `rustfs_io_get_object_response_size_bytes` | histogram | — | GetObject 响应大小 |
| `rustfs_io_operation_duration_seconds` | histogram | `operation` | IO 操作耗时 |
| `rustfs_io_timeout_events_total` | counter | `operation` | 发生超时的 IO 操作数 |
| `rustfs_operation_progress` | gauge | `operation` | 长时间运行操作的进度百分比 |
| `rustfs_operation_stalled` | counter | `operation` | 检测到停滞的操作数 |
| `rustfs_operation_completions` | counter | `operation`, `status` | 按状态统计的操作完成数 |
| `rustfs_io_queue_operations` | counter | `operation`, `priority` | IO 队列入队/出队操作数 |
| `rustfs_io_queue_size` | gauge | `priority` | 各优先级当前的 IO 队列深度 |
| `rustfs_io_starvation_events` | counter | `priority` | 低优先级 IO 饥饿事件数 |
| `rustfs_io_bandwidth_bps` | gauge | — | 观测到的 IO 带宽（字节/秒） |
| `rustfs_io_scheduler_decisions` | counter | — | 已执行的 IO 调度器决策数 |
| `rustfs_io_scheduler_load` | counter | `level` | 按负载级别统计的调度器决策数 |
| `rustfs_io_load_changes` | counter | `from`, `to` | IO 负载级别转换次数 |

### 背压

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_backpressure_state_changes` | counter | `from`, `to` | 背压状态转换次数 |
| `rustfs_backpressure_activations` | counter | — | 背压触发次数 |
| `rustfs_backpressure_deactivations` | counter | — | 背压解除次数 |
| `rustfs_backpressure_rejections` | counter | — | 因背压被拒绝的请求数 |
| `rustfs_backpressure_concurrent` | gauge | — | 限流器跟踪的当前并发请求数 |

### 容量

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_capacity_current_bytes` | gauge | — | 当前已用容量（字节） |
| `rustfs_capacity_update_total` | counter | `source` | 容量重新计算次数 |
| `rustfs_capacity_update_duration_seconds` | histogram | `source` | 重新计算容量的耗时 |
| `rustfs_capacity_cache_hits` | counter | — | 容量缓存命中次数 |
| `rustfs_capacity_cache_misses` | counter | — | 容量缓存未命中次数 |
| `rustfs_capacity_cache_served_total` | counter | `state` | 按缓存时效状态统计的容量查询响应数 |

### 并发锁

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_lock_contentions` | counter | — | 锁争用事件数 |
| `rustfs_lock_hold_time_secs` | histogram | — | 锁持有时长 |
| `rustfs_lock_spin_successes` / `rustfs_lock_spin_failures` | counter | — | 自旋锁获取结果 |
| `rustfs_lock_early_releases` | counter | — | 通过优化提前释放的锁次数 |
| `rustfs_object_lock_diag_acquire_duration_seconds` | histogram | — | 对象锁获取延迟（诊断模式） |
| `rustfs_object_lock_diag_hold_duration_seconds` | histogram | — | 对象锁持有时长（诊断模式） |
| `rustfs_object_lock_diag_slow_acquire_total` / `rustfs_object_lock_diag_slow_hold_total` | counter | — | 慢速锁获取/持有事件数（诊断模式） |

### 日志清理器

| 指标 | 类型 | 标签 | 含义 |
| --- | --- | --- | --- |
| `rustfs_log_cleaner_runs_total` | counter | — | 日志清理器运行次数 |
| `rustfs_log_cleaner_deleted_files_total` | counter | — | 已删除日志文件数 |
| `rustfs_log_cleaner_freed_bytes_total` | counter | — | 已回收字节数 |
| `rustfs_log_cleaner_rotation_total` / `rustfs_log_cleaner_rotation_failures_total` | counter | — | 日志轮转及轮转失败次数 |
| `rustfs_log_cleaner_rotation_duration_seconds` | histogram | — | 日志轮转耗时 |
| `rustfs_log_cleaner_active_file_size_bytes` | gauge | — | 当前活跃日志文件大小 |

:::note[其他指标]

还有一些已验证名称的指标，其类型与标签详情未在此展开，包括 `rustfs_scanner_cache_save_attempt_total`、`rustfs_scanner_cache_save_timeout_total`、`rustfs_scanner_cache_save_retry_total`、`rustfs_scanner_excess_object_versions_total`、`rustfs_scanner_excess_object_version_size_total`、`rustfs_scanner_excess_folders_total`、`rustfs_scanner_pending_heal_prune_total`、`rustfs_scanner_pending_heal_malformed_total`，以及 `rustfs_io_scheduler_*` / `rustfs_io_buffer_*` / `rustfs_timeout_dynamic_*` 系列。采集链路运行后，可直接在 Prometheus 中查看。

:::

## 建议告警

| 告警 | 信号 | 建议规则 |
| --- | --- | --- |
| 节点超过 2 分钟未就绪 | `rustfs_runtime_readiness_ready` gauge，或外部探针检测到 `GET /health/ready` 返回非 200 | `rustfs_runtime_readiness_ready == 0` 持续 `2m` |
| 重启循环 | `rustfs_start_total` | `increase(rustfs_start_total[10m]) > 3` |
| 修复积压增长 | `rustfs_heal_task_running` 和 `rustfs_heal_queue_delay_seconds` | 运行任务持续非零且队列延迟持续上升 `30m` |
| 扫描器停滞 | `rustfs_scanner_cycles_total` | `increase(rustfs_scanner_cycles_total[24h]) == 0` |
| 集群已用容量水位 | `rustfs_capacity_current_bytes` | 与部署总原始容量（自定义常量）对比，例如 `rustfs_capacity_current_bytes > 0.8 * <total-bytes>` |

:::note

OTLP 没有单盘用量和在线状态的专用指标。可查看控制台仪表板。配置单盘告警时，使用已配置的[别名](/operations/rc)采集 `rc admin info cluster local --json` 的输出。

:::

## 日志采集

日志输出目标由 `RUSTFS_OBS_LOG_DIRECTORY` 控制：

- **未设置**：日志写入 stdout。在容器环境中由容器日志驱动采集；在 systemd 主机上，stdout/stderr 由 **journald** 捕获，无需额外配置即可使用 `journalctl -u rustfs -f` 查看。
- **本地目录**（例如 `/var/log/rustfs/`）：RustFS 在该目录下写入轮转日志文件。可通过 `RUSTFS_OBS_LOG_FILENAME`、`RUSTFS_OBS_LOG_ROTATION_SIZE_MB`、`RUSTFS_OBS_LOG_ROTATION_TIME` 和 `RUSTFS_OBS_LOG_KEEP_FILES` 调整轮转策略。
- **URL**（包含 `://`）：日志直接发送到远程端点。

设置 `RUSTFS_OBS_ENDPOINT` 并启用日志导出后，日志还会通过 OTLP 导出；参考栈将其路由到 Loki，以便从 Grafana 查询。

```bash title="Example: file logs plus OTLP export"
RUSTFS_ADDRESS=":9000"
RUSTFS_CONSOLE_ADDRESS=":9001"
RUSTFS_CONSOLE_ENABLE=true
RUSTFS_OBS_LOGGER_LEVEL=error
RUSTFS_OBS_LOG_DIRECTORY="/var/log/rustfs/"
RUSTFS_OBS_ENDPOINT=http://otel-collector:4318
```