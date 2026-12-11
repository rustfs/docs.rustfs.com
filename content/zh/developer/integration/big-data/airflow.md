---
title: "Airflow"
description: "通过 Amazon S3 provider 在 Airflow DAG 与 RustFS 之间传输数据。"
---

本指南通过 Amazon S3 provider 的 hook、operator 与 sensor，将工作流编排平台 [Apache Airflow](https://github.com/apache/airflow) 接入 **RustFS**。你将注册自定义端点连接，运行一个向 RustFS 存储桶写入对象的 DAG，通过 `S3KeySensor` 等待对象键出现，再使用 `S3Hook` 读回对象。整个流程已在 `apache/airflow:3.3.2`（standalone，SequentialExecutor）和 `apache-airflow-providers-amazon` provider 环境下，针对 `rustfs/rustfs-x86-musl:v2.3.1` 验证通过。

前置条件：已安装 Docker，或已有可用的 Airflow 实例。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Scheduler["Airflow scheduler"] -->|"tasks"| Hook["S3Hook / operators"]
	Hook -->|"S3 API"| RustFS["RustFS :9000"]
	Sensor["S3KeySensor"] -->|"poll key"| RustFS
```

DAG 中的所有 S3 交互均经过 provider 的 S3 客户端，并通过连接的 `endpoint_url` 指向 RustFS。operator、sensor 与 hook 共用同一个连接配置。

## 1. 运行 Airflow

在禁用内置示例的情况下启动 standalone 实例，并创建演示存储桶：

```bash
docker run -d --name airflow --network oo-rustfs_default -p 8080:8080 \
  -e AIRFLOW__CORE__LOAD_EXAMPLES=False \
  -v "$PWD/dags":/opt/airflow/dags \
  apache/airflow:3.3.2 standalone

rc mb rustfs/airflow-demo
```

镜像预装了全部 provider，包括 `apache-airflow-providers-amazon`。

## 2. 注册 RustFS 连接

S3 provider 从连接的 extra 字段读取端点配置（请替换所有连接占位符）：

```bash
docker exec airflow airflow connections add rustfs \
  --conn-type aws \
  --conn-extra '{"endpoint_url": "http://<your-rustfs-endpoint>:9000", "region_name": "us-east-1", "aws_access_key_id": "<your-access-key>", "aws_secret_access_key": "<your-secret-key>"}'
```

`--conn-extra` 中的 `aws_access_key_id` 与 `aws_secret_access_key` 提供访问凭证；`endpoint_url` 则将 boto3 客户端从 AWS 重定向至 RustFS。

## 3. 编写 DAG

该 DAG 通过 operator 写入对象，通过 sensor 等待对象键出现，再使用 hook 读回校验：

```python title="rustfs_demo.py"
import datetime

from airflow.providers.amazon.aws.hooks.s3 import S3Hook
from airflow.providers.amazon.aws.operators.s3 import S3CreateObjectOperator
from airflow.providers.amazon.aws.sensors.s3 import S3KeySensor
from airflow.sdk import dag, task

@dag(
    schedule=None,
    start_date=datetime.datetime(2026, 1, 1),
    catchup=False,
    tags=["rustfs"],
)
def rustfs_demo():
    create = S3CreateObjectOperator(
        task_id="write_object",
        s3_bucket="airflow-demo",
        s3_key="dags/airflow-put.txt",
        data="written by airflow to rustfs",
        aws_conn_id="rustfs",
        replace=True,
    )

    wait = S3KeySensor(
        task_id="wait_for_object",
        bucket_key="dags/airflow-put.txt",
        bucket_name="airflow-demo",
        aws_conn_id="rustfs",
        timeout=120,
        poke_interval=10,
        mode="reschedule",
    )

    @task
    def read_object():
        hook = S3Hook(aws_conn_id="rustfs")
        body = hook.read_key(key="dags/airflow-put.txt", bucket_name="airflow-demo")
        print("read back:", body)
        assert body == "written by airflow to rustfs"

    create >> [wait, read_object()]

rustfs_demo()
```

注意导入路径：`S3CreateObjectOperator` 位于 `operators` 模块，而 `S3KeySensor` 位于 `sensors` 模块——从同一个模块导入两者会失败。

## 4. 取消暂停并触发运行

新 DAG 默认处于暂停状态，暂停期间触发的运行实例会一直停留在排队状态。请先取消暂停，再触发运行：

```bash
docker exec airflow airflow dags unpause rustfs_demo
docker exec airflow airflow dags trigger rustfs_demo
```

查看运行状态直至完成：

```bash
docker exec airflow airflow dags list-runs rustfs_demo | head -3
```

```text
dag_id       run_id                                    state
rustfs_demo  manual__2026-09-29T13:15:57.332688+00:00  success
```

三个任务全部成功：`write_object`、`wait_for_object` 和 `read_object`。

## 5. 验证 RustFS 中的对象

列出存储桶内前缀：

```bash
rc ls rustfs/airflow-demo/ -r
rc cat rustfs/airflow-demo/dags/airflow-put.txt
```

```text
[2026-09-29 13:16:01]       28 B dags/airflow-put.txt
written by airflow to rustfs
```

![RustFS 控制台中存储的 Airflow 对象](./images/rustfs-airflow-object.png)

## 6. 停止或重置

保留存储桶中的对象，仅清理演示容器：

```bash
docker rm -f airflow
```

删除已存储的数据：

```bash
rc rm rustfs/airflow-demo/ --recursive --force
```

## 故障排查

### 触发后 DAG 运行一直停留在 `queued` 状态

DAG 仍处于暂停状态。Airflow 3 中新建 DAG 默认暂停，该状态下触发的运行永远不会开始执行。运行 `airflow dags unpause rustfs_demo` 后，排队中的运行实例会自动启动。

### `cannot import name 'S3KeySensor' from 'airflow.providers.amazon.aws.operators.s3'`

sensor 位于独立的模块路径：`from airflow.providers.amazon.aws.sensors.s3 import S3KeySensor`。

### 任务报连接错误

`endpoint_url` 必须能在 Airflow 容器内部访问——请使用 RustFS 在 Docker 网络中的主机名，而非 `localhost`。如需检查组件健康状态，Airflow 3 的健康检查端点位于 `/api/v2/monitor/health`。

## 下一步

- 在使用更多 provider hook 之前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Amazon provider 文档](https://airflow.apache.org/docs/apache-airflow-providers-amazon/stable/index.html)，进一步了解 `S3ToLocalFilesystemOperator`、`LocalFilesystemToS3Operator` 等数据传输 operator。
