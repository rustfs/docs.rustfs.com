---
title: "RustFS distributed storage architecture"
description: "Learn how RustFS places objects, distributes shards and decides whether a set can serve reads and writes."
---

A **RustFS** cluster groups drives into storage pools. Each pool contains one or more erasure sets. In RustFS 1.1.0 every set in the cluster must have the same drive count. Pools can have different numbers of sets.

## Object placement and shards

Within a pool, RustFS maps an object key to a set. Reed–Solomon erasure coding splits each block into data shards and adds parity shards. A separate mapping assigns those shards to drives within that set. RustFS records the layout in `xl.meta` and uses it to reconstruct missing shards during reads and healing.

## A four-drive example

With four drives and `EC:2`, each block has two data shards and two parity shards. Any two valid shards of the same block can reconstruct its data. The baseline write quorum is three drives because the data and parity counts are equal. With two drives unavailable, data can still be recoverable while new writes lack quorum.

Count unavailable drives per set. One failed node can take several drives from a set offline. Check [set sizes and parity](../installation/requirement/ec-configuration.md) before choosing a topology.

See the RustFS 1.1.0 [placement rules](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/placement-repair-invariants.md) and [erasure coding specification](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/erasure-coding.md).

## Hybrid and multi-cloud storage [#hybrid-cloud]

For an on-premises cluster and a cloud deployment, choose how data moves between the two sites. Use [on-demand migration](../administration/data/bucket/on-demand-migration.md) to fetch missing objects from a remote source. To maintain a second copy of selected versions, enable versioning at both ends and configure [bucket replication](../administration/data/bucket/replication.md). Check replication lag before a failover. For configuration and identity synchronization between RustFS deployments, evaluate [site replication](../operations/high-availability/site-replication.md).
