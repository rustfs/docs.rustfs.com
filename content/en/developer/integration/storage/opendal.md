---
title: "OpenDAL"
description: "Access RustFS objects from applications through the Apache OpenDAL data access layer."
---

This guide connects [Apache OpenDAL](https://github.com/apache/opendal) — the unified data access layer — to **RustFS** through its `s3` service. You will run the OpenDAL Python binding against RustFS, write and read an object, list a prefix, and delete it. The workflow was verified with the `opendal` Python package 0.46 on `python:3.12-slim` and `rustfs/rustfs-x86-musl:v2.3.1`.

You need Docker and Python 3.9 or later. OpenDAL supports the same `s3` service from Rust, Java, Node.js, and Go bindings with equivalent settings.

## Architecture

```mermaid
flowchart LR
	App["Application"] -->|"Operator API"| OpenDAL["OpenDAL"]
	OpenDAL -->|"s3 service"| RustFS["RustFS :9000"]
```

An OpenDAL `Operator` bound to the `s3` service exposes a uniform API (`write`, `read`, `stat`, `list`, and `delete`) over the bucket, so the same application code runs against Amazon S3, RustFS, or any other supported service simply by changing the connection settings.

## 1. Set up the project

Install the Python binding:

```bash
pip install opendal
```

Create the script, replacing all connection placeholders:

```python title="opendal_demo.py"
import opendal

op = opendal.Operator(
    "s3",
    endpoint="http://<your-rustfs-endpoint>:9000",
    bucket="my-bucket",
    access_key_id="<your-access-key>",
    secret_access_key="<your-secret-key>",
    region="us-east-1",
)
op.write("opendal-demo/hello.txt", b"hello from opendal against rustfs")
print("read-back:", op.read("opendal-demo/hello.txt"))
print("content_length:", op.stat("opendal-demo/hello.txt").content_length)
for entry in op.list("opendal-demo/"):
    print("listed:", entry.path)
op.delete("opendal-demo/hello.txt")
print("deleted:", not op.exists("opendal-demo/hello.txt"))
```

The credential option names are `access_key_id` and `secret_access_key` — shorter names such as `access_key` are ignored and cause signing errors. Path-style addressing is the default for non-AWS endpoints.

## 2. Run the demo

Run the script from a machine that can reach RustFS:

```bash
python opendal_demo.py
```

```text
read-back: b"hello from opendal against rustfs"
content_length: 33
listed: opendal-demo/hello.txt
deleted: True
```

The round trip exercises the full object lifecycle: uploading the bytes, fetching them back with `read`, checking the object size with `stat`, enumerating the prefix with `list`, and removing the object with `delete`.

## 3. Verify objects in RustFS

Comment out the final `op.delete` line, run the script again, and list the prefix in RustFS:

```bash
rc ls rustfs/my-bucket/opendal-demo/ -r
```

```text
hello.txt
data/rows.csv
```

![OpenDAL objects stored in the RustFS Console](./images/rustfs-opendal-objects.png)

The objects visible in the RustFS Console match the exact keys written through the OpenDAL API.

## 4. Stop or reset

OpenDAL is a library and holds no state of its own. To clean up the demo objects:

```bash
rc rm rustfs/my-bucket/opendal-demo/ --recursive --force
```

## Troubleshooting

### `failed to load signing credential`

The operator received no usable credentials. Use the exact option names `access_key_id` and `secret_access_key`; other option names are silently ignored, causing request signing to fail.

### Connection or DNS errors on write

Confirm that the endpoint includes the scheme and port and is reachable from the application. Inside a Compose network, the hostname is `rustfs`; from the host, use `http://localhost:9000`.

## Next steps

- Review [S3 compatibility notes](/administration/protocols/s3) before adopting additional OpenDAL operations.
- Create dedicated production credentials with [Access Key Management](/security-compliance/iam/access-token).
- Follow the [OpenDAL documentation](https://opendal.apache.org/docs/) to use the same operator from Rust, Java, or Node.js.
