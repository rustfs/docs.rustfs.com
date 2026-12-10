---
title: "DevOps"
description: "S3 互換オブジェクトストレージインターフェースを経由して、DevOps プラットフォームとインフラストラクチャツールを RustFS に接続します。"
---

DevOps プラットフォームおよびインフラストラクチャツールのオブジェクトストレージ層として **RustFS** を使用します。

## プラットフォームとツール

- [Elasticsearch](./elasticsearch.md)
- [OpenSearch](./opensearch.md)
- [Gitea](./gitea.md)
- [Jenkins](./jenkins.md)
- [Terraform](./terraform.md)

アーティファクト、ステート、テレメトリデータは専用バケットに保存し、必要なバケット操作のみに権限を限定した認証情報を使用します。
