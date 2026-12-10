---
title: "CocoIndex"
description: "RustFS バケットに保存したドキュメントを CocoIndex で埋め込みベクトル化し、インデックスを構築します。"
---

このガイドでは、AI パイプライン向けの増分インデックスエンジンである [CocoIndex](https://github.com/cocoindex-io/cocoindex) を、ドキュメントソースとして **RustFS** に接続します。バケットのプレフィックス配下にある Markdown ファイルを一覧取得し、チャンク分割と埋め込み生成を行い、Postgres に保存してインデックスを検索するフローを構築します。この手順は、カスタム S3 エンドポイント経由で RustFS バケットから読み取る構成の CocoIndex `1.0.26` で検証済みです。

Python 3.11 以上と、フローの出力先および状態管理に使用する `pgvector` 拡張機能付き Postgres が必要です。

## アーキテクチャ

```mermaid
flowchart LR
	RustFS["RustFS :9000"] -->|"S3 source: *.md"| Flow["CocoIndex flow"]
	Flow -->|"chunks + embeddings"| PG["Postgres + pgvector"]
	Query["semantic query"] --> PG
```

CocoIndex はユーザーが構成した aiobotocore クライアント経由でソースオブジェクトを読み取るため、パススタイルアクセスを使用する RustFS をはじめ、任意の S3 互換エンドポイントに対応します。増分更新では安定した S3 パスをキーとして管理し、内容が変更されたオブジェクトのみを再処理します。

## 1. 環境を準備する

S3 コネクターを有効にした CocoIndex と埋め込み用ライブラリをインストールします。

```bash
python3 -m venv .venv
./.venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
./.venv/bin/pip install "cocoindex[amazon_s3]" asyncpg pgvector numpy python-dotenv sentence-transformers
```

接続プレースホルダーをすべて置き換えたうえで、ソースドキュメントをバケットのプレフィックス配下へアップロードします。

```bash
aws s3 cp ./docs s3://my-bucket/cocoindex-docs/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
upload: docs/rag-basics.md to s3://my-bucket/cocoindex-docs/rag-basics.md
upload: docs/rustfs-overview.md to s3://my-bucket/cocoindex-docs/rustfs-overview.md
```

## 2. フローを作成する

環境変数ファイルとフロー定義を作成します。S3 クライアントの作成時に `AWS_ENDPOINT_URL` を設定しておくと、aiobotocore が S3 互換エンドポイントとして接続先を認識します。

```ini title=".env"
S3_BUCKET=my-bucket
S3_PREFIX=cocoindex-docs/
AWS_ENDPOINT_URL=http://<your-rustfs-endpoint>:9000
AWS_ACCESS_KEY_ID=<your-access-key>
AWS_SECRET_ACCESS_KEY=<your-secret-key>
AWS_DEFAULT_REGION=us-east-1
COCOINDEX_DB=postgres://cocoindex:cocoindex@localhost:5432/cocoindex
POSTGRES_URL=postgres://cocoindex:cocoindex@localhost:5432/cocoindex
```

```python title="main.py"
import asyncio, os, sys
from dataclasses import dataclass
from typing import AsyncIterator, Annotated

import aiobotocore.session
import asyncpg
from dotenv import load_dotenv
from numpy.typing import NDArray
from pgvector.asyncpg import register_vector

load_dotenv()

import cocoindex as coco
from cocoindex.connectors import amazon_s3, postgres
from cocoindex.ops.sentence_transformers import SentenceTransformerEmbedder
from cocoindex.ops.text import RecursiveSplitter
from cocoindex.resources.chunk import Chunk
from cocoindex.resources.file import PatternFilePathMatcher

DATABASE_URL = os.environ["POSTGRES_URL"]
TABLE_NAME = "rustfs_doc_embeddings"
PG_SCHEMA_NAME = "coco_examples"
S3_BUCKET = os.environ["S3_BUCKET"]
S3_PREFIX = os.getenv("S3_PREFIX", "")
EMBED_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
PG_DB = coco.ContextKey[asyncpg.Pool]("db")
S3_CLIENT = coco.ContextKey[object]("s3_client")
EMBEDDER = coco.ContextKey[SentenceTransformerEmbedder]("embedder", detect_change=True)

_splitter = RecursiveSplitter()

@coco.lifespan
async def coco_lifespan(builder: coco.EnvironmentBuilder) -> AsyncIterator[None]:
    async with asyncpg.create_pool(DATABASE_URL, init=register_vector) as pool:
        builder.provide(PG_DB, pool)
        builder.provide(EMBEDDER, SentenceTransformerEmbedder(EMBED_MODEL))
        session = aiobotocore.session.get_session()
        async with session.create_client("s3") as s3_client:
            builder.provide(S3_CLIENT, s3_client)
            yield

@dataclass
class DocEmbedding:
    id: int
    filename: str
    text: str
    embedding: Annotated[NDArray, EMBEDDER]

@coco.fn
async def process_chunk(chunk: Chunk, filename: str, table: postgres.TableTarget[DocEmbedding]) -> None:
    table.declare_row(row=DocEmbedding(
        id=abs(hash(f"{filename}:{chunk.start.char_offset}")) % (10 ** 9),
        filename=filename, text=chunk.text,
        embedding=await coco.use_context(EMBEDDER).embed(chunk.text),
    ))

@coco.fn(memo=True)
async def process_file(file: amazon_s3.S3File, table: postgres.TableTarget[DocEmbedding]) -> None:
    text = await file.read_text()
    chunks = _splitter.split(text, chunk_size=2000, chunk_overlap=500, language="markdown")
    await coco.map(process_chunk, chunks, file.file_path.path.as_posix(), table)

@coco.fn
async def app_main() -> None:
    target_table = await postgres.mount_table_target(
        PG_DB, table_name=TABLE_NAME,
        table_schema=await postgres.TableSchema.from_class(DocEmbedding, primary_key=["id"]),
        pg_schema_name=PG_SCHEMA_NAME,
    )
    client = coco.use_context(S3_CLIENT)
    files = amazon_s3.list_objects(client, S3_BUCKET, prefix=S3_PREFIX,
                                   path_matcher=PatternFilePathMatcher(included_patterns=["**/*.md"]))
    await coco.mount_each(process_file, files.items(), target_table)

app = coco.App(coco.AppConfig(name="RustFSDocs"), app_main)

TOP_K = 5


async def query_once(
    pool: asyncpg.Pool,
    embedder: SentenceTransformerEmbedder,
    query: str,
    *,
    top_k: int = TOP_K,
) -> None:
    query_vec = await embedder.embed(query)
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            f"""
            SELECT filename, text, embedding <=> $1 AS distance
            FROM "{PG_SCHEMA_NAME}"."{TABLE_NAME}"
            ORDER BY distance ASC
            LIMIT $2
            """,
            query_vec,
            top_k,
        )
    for r in rows:
        score = 1.0 - float(r["distance"])
        print(f"[{score:.3f}] {r['filename']}")
        print(f"    {r['text']}")
        print("---")


async def query(initial_query: str | None = None) -> None:
    embedder = SentenceTransformerEmbedder(EMBED_MODEL)
    async with asyncpg.create_pool(DATABASE_URL, init=register_vector) as pool:
        if initial_query is not None:
            await query_once(pool, embedder, initial_query)
            return
        while True:
            q = input("Enter search query (or Enter to quit): ").strip()
            if not q:
                break
            await query_once(pool, embedder, q)


if __name__ == "__main__":
    initial = " ".join(sys.argv[1:]) if len(sys.argv) > 1 else None
    asyncio.run(query(initial))
```

## 3. RustFS からインデックスを構築する

```bash
set -a && . ./.env && set +a
./.venv/bin/cocoindex update main
```

```text
✅ app_main: 1 total | 1 added
✅ process_file: 2 total | 2 added
```

2 つの Markdown ファイルが RustFS バケットから読み込まれ、チャンク分割のうえ埋め込みベクトルとして Postgres に格納されました。続いて `main.py` のエントリーポイントからインデックスを検索します。スクリプトは `.env` を読み込み、同じモデルでクエリの埋め込みを計算して、最も類似度の高いチャンクを表示します。

```bash
./.venv/bin/python main.py "what does RustFS expose"
```

```text
[0.163] rag-basics.md
    Retrieval augmented generation combines a retriever and a generator.
---
```

検索対象となるチャンクの正本（source of truth）はバケット上にあります。RustFS 内のオブジェクトを更新して `cocoindex update main` を再実行すると、変更された箇所のみが増分で再インデックスされます。

![RustFS Console 上の CocoIndex ソースドキュメント](./images/rustfs-cocoindex-source.png)

## 4. 停止またはリセット

インデックス済みのドキュメントを削除するには、次を実行します。

```bash
aws s3 rm s3://my-bucket/cocoindex-docs --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## トラブルシューティング

### `Environment settings must provide Settings.db_path`

CocoIndex は自身の内部状態も Postgres に保存します。`COCOINDEX_DB`（および出力先用の `POSTGRES_URL`）に、`pgvector` 拡張機能が有効なデータベースを指定してください。

### フローからの `InvalidAccessKeyId` や接続タイムアウト

フロー実行前に環境変数がエクスポートされていません（`set -a && . ./.env && set +a`）。`AWS_ENDPOINT_URL` にはスキームを含める必要があり、認証情報は標準の `AWS_ACCESS_KEY_ID` と `AWS_SECRET_ACCESS_KEY` のペアで渡します。

### フローがファイルを 1 件も検出できない

プレフィックスとパスマッチャーの設定を確認します。`list_objects` は `S3_PREFIX` 配下を走査して `included_patterns` で絞り込むため、`aws s3 ls s3://my-bucket/cocoindex-docs/` で対象オブジェクトが存在することを確認してください。

## 次のステップ

- 同じバケットに追加のソースを接続する前に、[S3 互換性に関する注意](/administration/protocols/s3)を確認します。
- [アクセスキー管理](/security-compliance/iam/access-token)で、本番環境向けの専用認証情報を作成します。
- [CocoIndex Amazon S3 コネクタのドキュメント](https://cocoindex.io/docs/connectors/amazon_s3)を参照し、パスマッチャー、サイズ制限、ライブ更新を構成します。
