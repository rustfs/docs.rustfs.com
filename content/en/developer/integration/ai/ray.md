---
title: "Ray"
description: "Use Ray Data with RustFS as S3-compatible object storage to write and read Parquet datasets."
---

This guide connects [Ray](https://github.com/ray-project/ray) — the distributed AI and Python compute framework — to **RustFS** through Ray Data's S3 filesystem support. You will run a Ray job inside the official image, write a dataset as Parquet to a RustFS bucket, read it back, and verify the objects. The workflow was verified with `rayproject/ray:2.44.0-py311` (Ray 2.44, PyArrow filesystem) and `rustfs/rustfs-x86-musl:v2.3.1`.

You need Docker. This deployment is intended for local integration testing, not production.

## Architecture

```mermaid
flowchart LR
	Job["Ray job"] -->|"ray.data"| DS["Dataset"]
	DS -->|"Parquet files"| RustFS["RustFS :9000"]
```

Ray Data reads and writes datasets through PyArrow's `S3FileSystem`. Passing an `S3FileSystem` configured for RustFS routes all dataset operations (Parquet, CSV, and JSON) to the bucket.

## 1. Create the job file

Create the job script and replace the connection placeholders with your RustFS details:

```python title="ray_s3.py"
import ray
ray.init(ignore_reinit_error=True)

import pandas as pd
from pyarrow.fs import S3FileSystem

fs = S3FileSystem(
    endpoint_override="http://<your-rustfs-endpoint>:9000",
    access_key="<your-access-key>",
    secret_key="<your-secret-key>",
    region="us-east-1",
)

df = pd.DataFrame({"id": range(5), "value": [x * 1.5 for x in range(5)]})
ds = ray.data.from_pandas(df)
ds.write_parquet("my-bucket/ray-demo/events/", filesystem=fs)

back = ray.data.read_parquet("my-bucket/ray-demo/events/", filesystem=fs).take_all()
print("rows:", len(back))
print("sample:", back[0])
ray.shutdown()
```

`endpoint_override` takes the full endpoint URL including the scheme. PyArrow's `S3FileSystem` uses path-style addressing for custom endpoints automatically, so no extra flag is needed. The same filesystem object works with `write_csv`, `read_json`, and other Ray Data I/O methods.

## 2. Run the job

Run the script in the Ray image on the same Docker network as RustFS:

```bash
docker run --rm --network oo-rustfs_default \
  -v "$PWD/ray_s3.py":/tmp/ray_s3.py \
  rayproject/ray:2.44.0-py311 python /tmp/ray_s3.py
```

```text
rows: 5
sample: {'id': 0, 'value': 0.0}
```

## 3. Verify objects in RustFS

List the dataset prefix:

```bash
rc ls rustfs/my-bucket/ray-demo/ -r
```

Ray Data wrote the dataset as a Parquet block:

```text
ray-demo/events/0_000000_000000.parquet
```

![Ray dataset files stored in the RustFS Console](./images/rustfs-ray-data.png)

## 4. Stop or reset

Ray Data holds no state of its own. To delete the demo dataset:

```bash
rc rm rustfs/my-bucket/ray-demo/ --recursive --force
```

## Troubleshooting

### `Unable to connect to endpoint` or timeouts

Confirm that `endpoint_override` includes the URL scheme and is reachable from the Ray container. Inside a Compose network, the hostname is `rustfs`; from the host machine, use `http://localhost:9000`.

### `Access Denied` on write

Confirm that the access key and secret key are passed directly to `S3FileSystem` — Ray does not read the container's AWS environment variables along this code path.

## Next steps

- Review the [S3 compatibility notes](/administration/protocols/s3) before adopting additional Ray operations.
- Create dedicated production credentials with [Access Key Management](/security-compliance/iam/access-token).
- See the [Ray Data documentation](https://docs.ray.io/en/latest/data/data.html) to chain transformations, training ingestion, and checkpointing on the same bucket.
