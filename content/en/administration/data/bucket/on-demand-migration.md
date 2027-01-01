---
title: "On-demand migration"
description: "Pull missing objects into a RustFS bucket from an external source on a read or a backfill, with Cloudflare R2 as the worked example."
---

This page explains on-demand migration, what you need before you start, and a migration walkthrough. The walkthrough uses Cloudflare R2 as the worked example.

For a MinIO source, first compare [migration methods and rollback requirements](/en/reference/minio-migration).

## 1. Overview

On-demand migration is an inbound pull. When a client reads a key that is not in the local bucket, RustFS reads that object from the configured source, returns it, and stores it locally. You can also start a backfill to pull keys that no client has requested yet. RustFS never writes to or deletes objects on the source. New `PUT` and `DELETE` operations in RustFS are not synchronized back to the source, and subsequent source updates do not overwrite local copies. On-demand migration is not continuous replication.

| Goal | Use |
| --- | --- |
| Pull objects into RustFS from a provider in the list below, on a read miss or by backfill | On-demand migration |
| Push object versions from a RustFS bucket to another bucket | [Bucket replication](./replication.md) |
| Synchronize site configuration and identity data across deployments | [Site replication](/en/operations/high-availability/site-replication) |

[Bucket replication](./replication.md) is an outbound copy of object versions and requires versioning on both buckets. After a key is stored locally, on-demand migration does not keep following the source.

**Source connection** → **Provider** lists these sources. The names below match the Console labels. Google Cloud Storage appears as two separate entries: HMAC and Native.

1. Amazon S3
2. S3-compatible storage
3. MinIO
4. RustFS
5. Cloudflare R2
6. Google Cloud Storage (HMAC)
7. Azure Blob Storage (Native)
8. Google Cloud Storage (Native)

![RustFS Console Provider menu for on-demand migration, listing Amazon S3, S3-compatible storage, MinIO, RustFS, Cloudflare R2, Google Cloud Storage (HMAC), Azure Blob Storage (Native), and Google Cloud Storage (Native)](./images/rustfs-console-on-demand-migration-source-providers.png)

If you need a provider that is not in this list, open a pull request in the [RustFS repository](https://github.com/rustfs/rustfs) for official review.

:::warning[Do not close a replication loop]

Do not select a bucket that is already a replication target of this local bucket as the on-demand migration source.

:::

:::note[Enabling the source does not copy data]

**Migration active** means the bucket is attached to the source. Runtime counters stay at zero until a client reads a missing key or you start a backfill.

:::

## 2. Requirements

- An installed RustFS instance. Use the [Linux quick start](/en/installation/linux/quick-start) to install RustFS, sign in to the Console, and create a bucket. This walkthrough used Console v1.0.3 on port `9001`.
- The RustFS CLI, [`rc`](/en/operations/rc), on the host that will read the local bucket.
- A [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket for this example.

## 3. Migration

This section uses **Cloudflare R2 as the example**. A migration from any other provider in the Overview list follows the same flow: create an empty local bucket, enable on-demand migration, choose **Provider**, select **Test connection**, select **Enable migration**, then pull on a GET miss or with a backfill. Only the endpoint, credential, and bucket fields differ by provider.

Screenshots in this walkthrough use placeholders for the R2 account ID and access key. The terminal prompt host is `localhost`.

The credential and endpoint here are for the Cloudflare R2 example. For another provider, enter that system's endpoint, read credential, and bucket name in the same Console fields.

- A RustFS Console that includes **On-demand migration**. This walkthrough used Console v1.0.3, on port `9001`.
- A Console account that can open the local bucket's **Settings**.
- The RustFS CLI, [`rc`](/en/operations/rc), on the host that will read the local bucket.
- A Cloudflare R2 API token that can read objects in the source bucket. Prefer a token scoped to that bucket. Public access on the R2 bucket is not part of this flow.
- The R2 S3 endpoint for the source bucket, `https://<account-id>.r2.cloudflarestorage.com`. If the bucket uses a jurisdiction, copy the endpoint from the R2 dashboard.

Point `rc` at the local RustFS S3 API, not at R2:

```bash
rc alias set rustfs http://localhost:9000 <your-access-key> <your-secret-key> --region us-east-1 --bucket-lookup path
```

In this walkthrough, the local bucket is `migration` and the R2 bucket is `dl-rustfs`. Versioning is enabled on `migration`, and Object Lock is disabled; neither Object Lock nor versioning is required to enable on-demand migration. Note that with versioning enabled, a local delete marker can hide the underlying source key.

:::warning[Use a read-only source token]

Create an R2 token that can read the source bucket and cannot write or delete there. RustFS stores the secret server-side and does not return it to the Console.

:::

### 1. Create an empty local bucket

In the Console, open **Browser** → **Buckets**, create a bucket named `migration`, and confirm that it has no objects. Open **Settings** from that bucket when you are ready to attach the source.

![RustFS Console Browser showing the empty migration bucket before on-demand migration](./images/rustfs-console-empty-bucket-before-on-demand-migration.png)

### 2. Open on-demand migration

1. Open the `migration` bucket and select **Settings**.
2. Select **Automation**.
3. Find **On-demand migration**.
4. When it is not configured, select **Open migration settings** or **+ Enable on-demand migration**. When it is already active, select **Manage migration**.

Before a source is configured, the page shows no active migration source and displays **+ Enable on-demand migration**.

![RustFS Console on-demand migration page before a source is configured, with Enable on-demand migration](./images/rustfs-console-enable-on-demand-migration.png)

After the source is enabled, **Automation** shows **Migration active** and **Manage migration**.

![RustFS Console bucket Automation settings with on-demand migration active for the migration bucket](./images/rustfs-console-bucket-automation-on-demand-migration.png)

### 3. Point the bucket at Cloudflare R2

In **Enable on-demand migration**, set the source as follows. Replace the account ID and keys with your own R2 token. Leave the session token empty unless the token requires one. Leave **Local prefix** empty to expose the whole source namespace. This walkthrough saved no extra prefix (**All keys**, **No added prefix**).

| Field | Value in this walkthrough |
| --- | --- |
| Source | Cloudflare R2 |
| Endpoint | `https://<account-id>.r2.cloudflarestorage.com` |
| Region | `us-east-1` (the form also accepts `auto`) |
| Source Bucket | `dl-rustfs` |
| Addressing style | Automatic |
| Access Key | R2 access key ID |
| Secret Key | R2 secret |
| Session token | Empty |
| Local prefix | Empty |

![Enable on-demand migration form for a Cloudflare R2 source, with the endpoint and access key replaced by placeholders](./images/rustfs-console-on-demand-migration-r2-source-form.png)

### 4. Test the connection and enable migration

Select **Test connection**. A successful check reports **Connection test passed** and shows a sample object key from the source bucket. Then select **Enable migration**.

![Connection test passed inside the enable on-demand migration dialog, including a sample object key](./images/rustfs-console-on-demand-migration-connection-test-passed.png)

The same result also appears as a toast:

![Connection test passed toast on the on-demand migration dialog](./images/rustfs-console-on-demand-migration-connection-test-toast.png)

The configuration status becomes **Migration active**. Until something is read or backfilled, **Runtime status** stays at zero migrated objects and zero migrated data. **Latest job** stays **No backfill yet**.

![On-demand migration active for bucket migration, with runtime counters still at zero](./images/rustfs-console-on-demand-migration-active-zero-runtime.png)

### 5. Pull one object with rc cp

Read the local bucket with `rc`. Do not send this request to the R2 endpoint. In this walkthrough, the local bucket starts empty and pulls a single missing object. The first miss returns the object to the client and stores it locally. A later read of the same key is served from RustFS.

```bash
rc cp rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb /tmp/
```

```text
rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb -> /tmp/rustfs-nightly-2026-11-02.deb (71.34 MiB)
```

Use another key if your source bucket does not contain this object. The terminal screenshot below shows the `rc cp` pull followed by `rc ls` listings of the local nightly prefix. The single `rc cp` command above pulls the 71.34 MiB object.

![Terminal showing rc cp pulling one 71.34 MiB object through the local migration bucket during on-demand migration](./images/rustfs-rc-cp-on-demand-migration-single-object.png)

The same nightly prefix on the R2 bucket, as it appeared in the Cloudflare dashboard:

![Cloudflare R2 object list for the nightly prefix used as the on-demand migration source](./images/rustfs-cloudflare-r2-nightly-objects-before-migration.png)

The bucket-size figure on that dashboard is Cloudflare's total for the bucket. The RustFS counters later on this page are what the migration job reported.

After the single-object pull, the Console **Browser** shows that object in the local bucket:

![RustFS Console Browser showing rustfs-nightly-2026-11-02.deb after an on-demand migration read](./images/rustfs-console-browser-single-object-on-demand-migration.png)

### 6. Backfill a prefix

**Start backfill** scans the source and pulls keys that are not already local. The dialog in this walkthrough used these settings:

| Option | Meaning | Walkthrough value |
| --- | --- | --- |
| Source listing prefix | List only this prefix | `artifacts/rustfs/packages/nightly/` |
| Existing local objects | What to do when the key is already local | **Always skip** |
| Dry run | List matches without queueing or writing objects | On for the rehearsal, then off for the pull |

**Dry run** lists matching objects without queueing or writing any object. Confirm the prefix, then turn **Dry run** off before you pull.

![Start background backfill dialog with a nightly prefix, Always skip, and Dry run enabled](./images/rustfs-console-on-demand-migration-backfill-dry-run.png)

A prefix listing recorded during the walkthrough follows. The first key was truncated in the captured terminal output; the full key has the form `artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-29.deb`. Timestamps are recorded in UTC from the walkthrough environment. The full listing is longer than this excerpt.

```text
…ghtly-2026-10-29.deb
[2026-11-02 03:25:08]  70.36 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-30.deb
[2026-11-02 03:25:08]  70.65 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-31.deb
[2026-11-02 03:25:08]  71.15 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-01.deb
[2026-11-02 03:14:39]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb
[2026-11-02 03:25:08]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-latest.deb
```

While a backfill is writing objects, the Console shows listed and pulled counts. It does not show a completion percentage while the source scan is still running.

![Backfill in progress dialog with objects listed, objects pulled, and migrated data](./images/rustfs-console-on-demand-migration-backfill-in-progress.png)

### 7. Run a dry run, then backfill the source namespace

Leave **Source listing prefix** empty to scan the configured source namespace. Run **Dry run** first and confirm the listed set. Then turn **Dry run** off and start the backfill.

A dry run in this walkthrough finished with objects listed and nothing pulled:

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 0 | 0 | 0 | 0 B |

![Background backfill completed after a dry run, with 128 objects listed and none pulled](./images/rustfs-console-on-demand-migration-backfill-listed-only.png)

The full backfill that followed, with an empty prefix, finished as follows:

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 127 | 1 | 0 | 8.0 GiB |

![Background backfill completed for the source namespace, with 127 objects pulled and no failed objects](./images/rustfs-console-on-demand-migration-backfill-completed.png)

### 8. Verify the bucket

On the on-demand migration page, check:

1. **Runtime status** — migrated objects and migrated data are no longer zero, and no pull failures are recorded.
2. **Background backfill** — the latest job shows the listed, pulled, skipped, and failed counts.
3. **Browser** and `rc` — list the prefix with `rc ls`, as in the terminal session above, and read a local key again with `rc cp`.

In this walkthrough, the runtime panel showed **Migrated data** of 8.1 GiB and **Migrated objects** of 128. The latest backfill showed Listed 128, Pulled 127, Skipped 1, Failed objects 0, and Data 8.0 GiB.

![On-demand migration runtime and completed backfill after the Cloudflare R2 pull](./images/rustfs-console-on-demand-migration-runtime-after-backfill.png)

The bucket list after the walkthrough shows `migration` with 128 objects and 8.1 GiB:

![RustFS Console bucket list with the migration bucket after on-demand migration](./images/rustfs-console-bucket-list-after-on-demand-migration.png)

:::warning[The local copy does not track the source]

Subsequent changes to the same key on R2 do not overwrite the local copy. A local `PUT` to that key is not written back to the source and takes precedence over the source key. On-demand migration is not continuous replication.

:::

### Next steps

- [Configure bucket replication](./replication.md) when you need an outbound copy
- [Install and use rc](/en/operations/rc)
- [Configure site replication](/en/operations/high-availability/site-replication) for site configuration and identity data
