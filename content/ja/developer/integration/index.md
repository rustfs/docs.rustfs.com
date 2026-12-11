---
title: "連携"
description: "RustFS を、リバースプロキシ、バックアップツール、データベース、ビッグデータとストレージのシステム、AI とクラウドネイティブのプラットフォーム、オブザーバビリティプラットフォーム、コンテナレジストリ、DevOps ツールと連携させます。"
---

このセクションでは、S3 互換 API 経由で **RustFS** を各種インフラストラクチャおよびアプリケーション基盤と連携させる方法を解説します。

## 連携のカテゴリ

- [リバースプロキシ](./reverse-proxy/index.md): Nginx、Traefik、Caddy、HAProxy、Envoy
- [バックアップ](./backup/index.md): Kopia、Longhorn、Restic、Velero
- [AI](./ai/index.md): MLflow、Ray、vLLM などの AI プラットフォーム
- [データベース](./database/index.md): ClickHouse、Databend、Doris、DuckDB、InfluxDB、LanceDB、Milvus、Trino、Vitess
- [ビッグデータ](./big-data/index.md): Airflow、AutoMQ、Delta Lake、DolphinScheduler、Flink、Hive、Hudi、Iceberg、Kafka、Paimon、PyIceberg、SeaTunnel、Spark、Zeppelin
- [ストレージ](./storage/index.md): Alluxio、lakeFS、OpenDAL、SFTPGo、s3fs、ZeroFS
- [クラウドネイティブ](./cloud-native/index.md): Cortex、Flux、celld
- [オブザーバビリティ](./observability/index.md): Fluentd、GreptimeDB、Loki、OpenObserve、OpenTelemetry、Tempo、Thanos、VictoriaMetrics などのテレメトリシステム
- [その他](./others/index.md): capo SDK、rclone、JuiceFS、Nextcloud、tusd
- [コンテナレジストリ](./registry/index.md): Docker Registry、Harbor
- [DevOps](./devops/index.md): Elasticsearch、Gitea、Jenkins、OpenSearch、Terraform

各ガイドでは、連携先システムを設定する際に必要となる RustFS のエンドポイントおよびアクセス方式の要件を説明しています。
