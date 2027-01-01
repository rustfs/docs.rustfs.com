---
title: "MinIO to RustFS migration decision table"
description: "Choose between an S3 copy, on-demand migration and a drive-level evaluation for RustFS 1.1.0."
---

For **RustFS 1.1.0**, we recommend copying objects over S3 to separate storage when you need a rollback path. Record the exact MinIO release, target image digest or binary build, pool layout, encryption and version history before choosing a method.

## Choose a migration path [#decision-table]

| Source and requirements | RustFS 1.1.0 path | What to verify |
| --- | --- | --- |
| MinIO can serve the required objects over S3 | Copy to a separate cluster via the [S3 API](./s3-compatibility.md) | Compare keys, sizes, checksums and application reads. Plan separately for old versions, delete markers, retention, policies and identities. |
| Objects should arrive on first read or by backfill | Use [on-demand migration](../administration/data/bucket/on-demand-migration.md) into an empty bucket | Freeze source changes or reconcile them. A cached key stops following the source. Writes to RustFS do not flow back. |
| Unencrypted MinIO drives, `xl.meta` metadata versions 1–3 | `default` and `full` can read this metadata | Test on an isolated copy. Check every [erasure set](./distributed-architecture.md). [RustFS 1.1.0](https://github.com/rustfs/rustfs/releases/tag/1.1.0) rejects mixed set widths across pools. |
| MinIO server-side encryption or IAM records encrypted by the built-in static KMS | Standard builds cannot import these encrypted objects or KMS-encrypted identities | Prefer an authorized S3 copy. Verify access at the source and encryption at the destination. |
| Tiered objects, unknown build or untested source release | Direct drive reuse is unverified | Keep the source intact. Test retrieval and restore before committing to a cutover. |

## Build and evidence limits

The [1.1.0 format contract](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/minio-file-format-compat.md) covers a separate `m-compatible` build. Released binaries and images omit it. Its read support for SSE-S3 and SSE-KMS requires MinIO’s static master key. SSE-C requires the customer key and has unit-level coverage only. Neither build supports direct import of objects encrypted through KES, a KMS plugin or MinKMS.

The [fixture lab](https://github.com/rustfs/rustfs/blob/1.1.0/crates/rio-v2/tests/minio_fixture_lab/README.md) pins MinIO `RELEASE.2025-09-07T16-13-09Z`. Passing a fixture test establishes evidence only for the tested artifact and build. Validate your own topology, credentials and workload independently.

## Cutover and rollback

Pause writes, reconcile the final changes, verify recovery from backup and run application checks before switching endpoints. Keep the original MinIO deployment intact. After RustFS accepts writes, reconcile new data and deletions before redirecting clients back. Never rely on restarting MinIO against drives modified by RustFS as a rollback procedure.
