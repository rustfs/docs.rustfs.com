---
title: "Pool Expansion"
description: "Add a storage pool to a RustFS cluster and verify the expanded topology through the Console or rc."
---

Add a storage pool to a running **RustFS** deployment on Linux with systemd. Choose **cold expansion** for a coordinated restart with a brief outage, or **hot expansion (Beta)** to keep serving S3 requests while the new pool joins. Use only one procedure.

## Match the existing stripe width and parity

**Every new pool must match the existing pools in all three settings.** Compare effective values, even if RustFS selected them automatically. Stripe width is the number of drives per erasure set, not the total number of drives in a pool. The new drives must form complete sets of that width.

| Environment variable | What must match | Example |
| --- | --- | --- |
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | Drives per erasure set | `4` |
| `RUSTFS_STORAGE_CLASS_STANDARD` | Parity shards for `STANDARD` | `EC:2` |
| `RUSTFS_STORAGE_CLASS_RRS` | Parity shards for `REDUCED_REDUNDANCY` | `EC:1` |

Check the running layout in the Console and compare the startup files with the [erasure coding (EC) configuration](../../installation/requirement/ec-configuration.md). Do not change the existing layout to match the example. Back up critical data and configuration, record the current pools and capacity, and verify cluster health, DNS, clock synchronization, and connectivity between nodes on port `9000`.

## Prepare the disks and install RustFS for either method

This example adds `rustfs-node2` (pool 1) to `rustfs-node1` (pool 0). Each node has four drives. Complete these steps on **the new node only** before either procedure.

### Prepare four empty drives

Identify the devices by serial number with `lsblk -o NAME,SERIAL,SIZE,FSTYPE,MOUNTPOINTS`. Follow the [Linux disk preparation guide](../../installation/linux/prerequisites-and-service.md) to format **only the empty new drives** as XFS and mount them persistently through `/etc/fstab`, one per directory. Verify four distinct devices, not directories on the root file system:

```bash
for path in /data/rustfs{1..4}; do
  findmnt --mountpoint "$path" -o SOURCE,TARGET,FSTYPE,OPTIONS || break
done
```

### Install the service without starting it

Install the same RustFS release as pool 0 and [configure the systemd unit](../../installation/linux/prerequisites-and-service.md). Give the service account read/write access to all four mounts. Run `sudo systemctl daemon-reload` and confirm `systemctl is-active rustfs` reports `inactive`. Use the existing cluster credentials and EC settings. Set the following **complete target** in the new node's startup file:

```ini title="/etc/default/rustfs"
RUSTFS_VOLUMES="http://rustfs-node1:9000/data/rustfs{1...4}/mnmd http://rustfs-node2:9000/data/rustfs{1...4}/mnmd"
```

:::warning[Do not initialize a separate deployment]

Keep every existing expression unchanged and in order. Append the new expression after a space. Never start the new node with only its own drives: it can generate a different deployment ID and prevent the pool from joining.

:::

## Cold expansion

```mermaid
flowchart LR
  A["rustfs-node1: stop"] --> B["RUSTFS_VOLUMES: 0 + 1"]
  B --> C["rustfs-node1: start"]
  B --> D["rustfs-node2: start"]
  C --> E["Pools 0 and 1 online"]
  D --> E
```

1. Finish disk and service preparation above. Drain client traffic, then run `sudo systemctl stop rustfs` on **all existing nodes**. The outage starts here.
2. Update `/etc/default/rustfs` on each existing node. Compare the full `RUSTFS_VOLUMES` value and all three layout settings with the new node.
3. Run `sudo systemctl start rustfs` in parallel on **all old and new nodes**. Do not wait for one node to become ready before starting the others.
4. Confirm `systemctl is-active rustfs` reports `active` everywhere. Complete the pool and S3 checks below before restoring client traffic.

## Hot expansion (Beta)

Complete the same disk and service preparation, but **leave existing nodes running**. Use a release that provides **Cluster Management > Pool Management > Expansion** in the Console. For direct Console input, RustFS must be able to write its startup file (`/etc/default/rustfs` or the path set by `RUSTFS_CONFIG_FILE`) to persist the change.

```mermaid
sequenceDiagram
    participant C as Console
    participant A as rustfs-node1
    participant B as rustfs-node2
    C->>A: Enter Maintenance Mode
    B->>A: Join (0 + 1)
    Note over B: Standby
    C->>A: Check Configuration
    C->>A: Run Preflight Check
    A->>B: Preflight
    B-->>A: Ready for hot reload
    C->>A: Exit Maintenance & Hot-Reload
    A->>B: Activate
    A-->>C: Pools 0 and 1 online
```

1. On the existing cluster, select **Enter Maintenance Mode**. S3 reads and writes continue, but the topology is locked. You cannot start rebalancing or decommissioning.
2. Start **only the new node** with the complete target configuration: `sudo systemctl start --no-block rustfs`. It waits in standby for activation. Monitor startup with `sudo journalctl -u rustfs -f`. Keep it out of the client load balancer.
3. Under **Target Storage Pool Configuration**, enter the entire space-separated list in **Target RUSTFS_VOLUMES**. Copy only the text between the quotes in the example, not the assignment or just the new pool.
4. Select **Check Configuration**, then **Run Preflight Check**. If a check fails, correct the reported mismatch or wait for drive initialization and rerun both checks. Do not apply until all nodes are ready for hot reload.
5. Select **Exit Maintenance & Hot-Reload**. Confirm maintenance mode has ended and every startup file contains the expanded `RUSTFS_VOLUMES`. Run the checks below before routing traffic to the new node.

## Verify either expansion

In **Pool Management**, verify that both pools are active and online, all eight drives are online, and the capacity increase matches your plan. Older Consoles also show pool count and capacity under **Rebalance**.

![Rebalance view showing two pools and their combined capacity](./images/pool-expansion-console.png)

Configure the `rustfs` alias in [`rc`](../rc.mdx) for your normal S3 endpoint. Compare the pool list with the original and inspect the new pool by its zero-based ID (`1` here):

```bash
rc admin pool list rustfs
rc admin pool status rustfs 1 --by-id
```

Read a known object from before expansion. Then use an existing test bucket with read/write access to round-trip a new object. Run in an empty working directory:

```bash
key="rustfs/my-bucket/expansion-$(date +%s)/hello.txt"
printf 'RustFS pool expansion\n' > hello.txt
rc cp ./hello.txt "$key" &&
  rc cp "$key" ./downloaded.txt &&
  cmp hello.txt downloaded.txt
```

`cmp` exits with status `0` and no output if the bytes match. This verifies S3 access, not which pool received the object.

## Next steps

Existing objects stay in their original pools unless you [rebalance data](./data-rebalancing.md). `rc admin expand` manages rebalancing, not pool creation. For Kubernetes, use the [Helm pool configuration](../../installation/cloud-native/index.md) instead of editing systemd files. See the [illustrated expansion walkthrough](https://rustfs.com/blog/pool-expansion-cold-and-hot-expansion/) for Console screenshots.
