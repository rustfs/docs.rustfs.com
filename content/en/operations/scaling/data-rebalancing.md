---
title: "Rebalancing"
description: "Redistribute existing objects across active RustFS storage pools through the Console or rc."
---

Rebalancing redistributes existing objects across active RustFS storage pools so storage utilization converges across the cluster.

## Overview

### Requirements

- Install [`rc`](/operations/rc) on the administration host before using the `rc` workflow in this guide.
- Configure credentials with rebalance administration permission.

After [Pool Expansion](./storage-pool-expansion.md), new writes can use the added capacity, but existing objects remain in their original pools. **Rebalancing** moves existing objects across all active pools so their used-capacity ratios converge.

Rebalancing requires at least two active pools. RustFS rejects a new rebalance while another rebalance or a pool decommission is running. Stopping a rebalance does not move objects that have already been relocated back to their original pools.

Before starting, verify that all nodes and disks are healthy, no decommission is active, and the cluster has enough free capacity for normal writes during the operation. Schedule the operation during a lower-traffic period because object movement consumes disk, network, and CPU resources.

## Operation

### Start rebalancing in the Console

1. Sign in to the RustFS Console with an account that has rebalance administration permission.
2. Open **Rebalance**.
3. Review the active pools and their used-capacity ratios.
4. Select **Start Rebalance** and confirm the operation.
5. Keep the page open or return to it periodically to review per-pool progress.
6. Use **Stop Rebalance** only when you need to halt the operation. Objects that have already moved remain in their new pools.

![RustFS Console showing a rebalance in progress with moved bytes and objects](./images/rebalance-running-console.png)

### Start rebalancing with rc

If needed, create an [`rc` alias](/operations/rc) with the S3 address and the trusted management address. Enter credentials at the prompts.

```bash
rc alias set rustfs https://rustfs.example.com:9000 --admin-endpoint https://mgmt.internal.example.com:9001
```

Start the rebalance:

```bash
rc admin rebalance start rustfs
```

Check progress:

```bash
rc admin rebalance status rustfs
```

The status includes the operation ID and per-pool usage, moved bytes, object and version counts, remaining buckets, elapsed time, and estimated completion time when available.

To stop a running rebalance:

```bash
rc admin rebalance stop rustfs
```

`rc admin expand start|status|stop` and the `scale` alias expose the same post-expansion rebalance workflow.

## Verification

### Verify rebalancing in the Console

Wait until the Rebalance page reports `Completed`. Confirm that:

![RustFS Console showing a completed rebalance and balanced pool usage](./images/rebalance-completed-console.png)

- No pool reports a failed or stopped state.
- Used-capacity ratios have converged across the active pools.
- All nodes and disks remain online.
- Normal object reads and writes succeed.

### Verify rebalancing with rc

Run:

```bash
rc admin rebalance status rustfs
rc admin pool list rustfs
```

Verify that the rebalance status is `Completed`, remaining bucket counts are zero, and no failures are reported. Compare the per-pool usage ratios with the values recorded before the operation, then read an existing object and write a new test object through the S3 endpoint.
