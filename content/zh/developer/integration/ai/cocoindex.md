---
title: "CocoIndex"
description: "使用 CocoIndex 将存放在 RustFS 存储桶中的文档索引为向量。"
---

本指南将面向 AI 数据流水线的增量索引引擎 [CocoIndex](https://github.com/cocoindex-io/cocoindex) 接入 **RustFS** 作为文档源。你将构建一条处理流（flow）：从存储桶前缀列出 Markdown 文件，切分并生成向量嵌入（embedding），将向量写入 Postgres，最后执行语义检索。整个流程已在 CocoIndex `1.0.26` 上通过自定义 S3 API 端点读取 RustFS 存储桶验证通过。

前置条件：Python 3.11+ 以及启用了 `pgvector` 扩展的 Postgres（用于存放处理流的目标表与状态数据）。

## 架构

```mermaid
flowchart LR
	RustFS["RustFS :9000"] -->|"S3 source: *.md"| Flow["CocoIndex flow"]
	Flow -->|"chunks + embeddings"| PG["Postgres + pgvector"]
	Query["semantic query"] --> PG
```

CocoIndex 通过你自行创建的 aiobotocore 客户端读取源对象，因此适配任意兼容 S3 的端点——包括采用路径式寻址的 RustFS。增量更新以稳定的 S3 路径为键，仅重新处理内容发生变更的对象。

## 1. 准备环境

安装带 S3 连接器的 CocoIndex 及向量化相关依赖：

```bash
python3 -m venv .venv
./.venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
./.venv/bin/pip install "cocoindex[amazon_s3]" asyncpg pgvector numpy python-dotenv sentence-transformers
```

将源文档上传至存储桶前缀（请替换所有连接占位符）：

```bash
aws s3 cp ./docs s3://my-bucket/cocoindex-docs/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
upload: docs/rag-basics.md to s3://my-bucket/cocoindex-docs/rag-basics.md
upload: docs/rustfs-overview.md to s3://my-bucket/cocoindex-docs/rustfs-overview.md
```

## 2. 编写处理流

创建环境变量文件与处理流脚本。设置 `AWS_ENDPOINT_URL` 后，aiobotocore 创建的 S3 客户端会自动指向兼容 S3 的端点：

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

## 3. 从 RustFS 构建索引

```bash
set -a && . ./.env && set +a
./.venv/bin/cocoindex update main
```

```text
✅ app_main: 1 total | 1 added
✅ process_file: 2 total | 2 added
```

两份 Markdown 文档均已从 RustFS 存储桶读取、切分并向量化写入 Postgres。使用 `main.py` 入口查询索引，脚本会加载 `.env`，用同一模型对查询文本生成向量并输出最相近的分块（chunk）：

```bash
./.venv/bin/python main.py "what does RustFS expose"
```

```text
[0.163] rag-basics.md
    Retrieval augmented generation combines a retriever and a generator.
---
```

检索命中的分块以存储桶中的文档为唯一数据源——在 RustFS 中更新文档后重新运行 `cocoindex update main`，系统仅会对变更部分执行增量重建。

![RustFS 控制台中的 CocoIndex 源文档](./images/rustfs-cocoindex-source.png)

## 4. 停止或重置

删除已索引的文档对象：

```bash
aws s3 rm s3://my-bucket/cocoindex-docs --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `Environment settings must provide Settings.db_path`

CocoIndex 自身的状态数据也存储在 Postgres 中。请将 `COCOINDEX_DB`（以及目标表使用的 `POSTGRES_URL`）指向已启用 `pgvector` 扩展的数据库。

### 处理流报 `InvalidAccessKeyId` 或连接超时

运行处理流前未导出环境变量（`set -a && . ./.env && set +a`）。`AWS_ENDPOINT_URL` 必须包含协议前缀；访问凭证使用标准的 `AWS_ACCESS_KEY_ID` 与 `AWS_SECRET_ACCESS_KEY`。

### 处理流读取不到对象

请检查前缀与路径匹配规则——`list_objects` 会遍历 `S3_PREFIX` 并按 `included_patterns` 过滤。可先运行 `aws s3 ls s3://my-bucket/cocoindex-docs/` 确认对象存在。

## 下一步

- 在接入更多数据源之前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [CocoIndex Amazon S3 连接器文档](https://cocoindex.io/docs/connectors/amazon_s3)配置路径匹配器、大小限制与实时增量更新。
