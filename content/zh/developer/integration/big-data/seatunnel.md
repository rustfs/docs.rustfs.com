---
title: "SeaTunnel"
description: "使用 S3File 连接器在 SeaTunnel 与 RustFS 之间传输数据。"
---

本指南通过 S3File 连接器将数据集成引擎 [Apache SeaTunnel](https://github.com/apache/seatunnel) 接入 **RustFS**。你将运行一个批处理作业，使用 FakeSource 生成测试数据并以 JSON 文件形式写入 RustFS 存储桶。整个流程已在 SeaTunnel 2.3.12 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker 和 `rc` 客户端。

## 架构

```mermaid
flowchart LR
	Fake["FakeSource"] -->|"rows"| Job["SeaTunnel engine"]
	Job -->|"S3File sink"| RustFS["RustFS :9000"]
```

S3File sink 基于 Hadoop S3A 文件系统写入数据，因此连接器需要同时接收自身的凭证选项以及标准的 Hadoop `fs.s3a.*` 配置项。

## 1. 检查运行镜像

S3 连接器与 Hadoop AWS JAR 包均已预装在官方镜像中：

```bash
docker run --rm apache/seatunnel:2.3.12 \
  sh -c "ls /opt/seatunnel/connectors/ | grep s3; ls /opt/seatunnel/lib/ | grep hadoop-aws"
```

```text
connector-file-s3-2.3.12.jar
seatunnel-hadoop-aws.jar
```

## 2. 编写作业配置

配置时需注意两处细节：sink 在初始化校验阶段会检查 `access_key`/`secret_key`，而底层 S3A 客户端实际读取 `fs.s3a.*` 键，因此两组凭证均需提供；另外端点地址不能包含协议前缀，镜像内置的 Hadoop 版本会拒绝带 `http://` 的端点写法：

```text title="seatunnel-rustfs.conf"
env {
  parallelism = 1
  job.mode = "BATCH"
}

source {
  FakeSource {
    plugin_output = "fake"
    row.num = 5
    schema = {
      fields {
        id = "int"
        name = "string"
        value = "double"
      }
    }
  }
}

sink {
  S3File {
    bucket = "s3a://seatunnel-demo"
    access_key = "<your-access-key>"
    secret_key = "<your-secret-key>"
    fs.s3a.endpoint = "<your-rustfs-endpoint>:9000"
    fs.s3a.access.key = "<your-access-key>"
    fs.s3a.secret.key = "<your-secret-key>"
    fs.s3a.aws.credentials.provider = "org.apache.hadoop.fs.s3a.SimpleAWSCredentialsProvider"
    fs.s3a.connection.ssl.enabled = "false"
    file_format_type = "json"
    path = "/out"
  }
}
```

## 3. 运行作业

```bash
docker run --rm --network oo-rustfs_default \
  -v "$PWD/seatunnel-rustfs.conf":/task.conf:ro \
  apache/seatunnel:2.3.12 \
  sh -c "cd /opt/seatunnel && ./bin/seatunnel.sh --config /task.conf -e local"
```

```text
2026-10-07 ... INFO  ... Submit job finished, job id: 1159846059493556225
```

## 4. 验证 RustFS 中的对象

```bash
rc ls rustfs/seatunnel-demo/out/
rc cat rustfs/seatunnel-demo/out/T_1159846059493556225_2de3d99235_0_1_0.json | head -1
```

```text
out/T_1159846059493556225_2de3d99235_0_1_0.json
{"id":168282592,"name":"ELyqD","value":1.594479327987022E308}
```

FakeSource 生成的 5 行数据已作为单个 JSON 对象写入存储桶。

![RustFS 控制台中存储的 SeaTunnel 输出文件](./images/rustfs-seatunnel-out.png)

## 5. 停止或重置

`-e local` 模式下 SeaTunnel 无状态。删除输出：

```bash
rc rm rustfs/seatunnel-demo/ --recursive --force
```

## 故障排查

### `Plugin PluginIdentifier{... pluginName='S3'} not found`

sink 类注册名为 `S3File`，不是 `S3`。

### `There are unconfigured options, the options('access_key', 'secret_key') are required`

即使已提供 `fs.s3a.*` 配置，S3File sink 仍要求显式声明自身的 `access_key`/`secret_key` 选项。请按第 2 步同时配置两组参数。

### `No AWS Credentials provided by InstanceProfileCredentialsProvider`

因缺少 `fs.s3a.aws.credentials.provider` 及 `fs.s3a.access.key`/`fs.s3a.secret.key`，协调端的 S3A 客户端回退到了实例配置文件凭证提供程序。请按第 2 步补齐这三项配置。

### 作业卡在 `doesBucketExist`

镜像内置的 Hadoop 版本不接受带 `http://` 协议前缀的端点。请将 `fs.s3a.endpoint` 设为纯 `host:port` 形式，并配置 `fs.s3a.connection.ssl.enabled = "false"`。

## 下一步

- 在启用更多 SeaTunnel 连接器前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [SeaTunnel S3File 文档](https://seatunnel.apache.org/docs/connector-v2/sink/S3File)，了解 Parquet/ORC 格式、分区写入以及配套的 S3File source 配置。
