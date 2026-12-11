---
title: "Node failures"
description: "Prepare a replacement node, update its configuration, restore cluster membership, and verify data healing."
---

A distributed RustFS cluster uses erasure coding to stay readable and writable when some nodes fail, and it heals data automatically when a node rejoins. This guide walks you through the following steps:

1. Start the replacement node and match its software environment to the cluster.
2. Update DNS or `/etc/hosts` so that the old hostname resolves to the new node.
3. Install the same RustFS version as the other nodes.
4. Start the replacement node so it rejoins the cluster and begins data healing.
5. Monitor healing progress, then run follow-up checks.

## 1. Prepare the replacement node

* **Hardware**
  Ensure the replacement node's hardware (CPU, memory, network, and drive type) matches or exceeds the failed node's specifications. Higher-spec hardware is supported and will not degrade cluster performance.
  Run the same operating system, kernel, and system library versions as the remaining nodes to keep runtime behavior consistent across the cluster.

* **Exclusive drive access**
  As with physical drive replacements, RustFS requires exclusive ownership of its storage volumes. Do not allow other processes or scripts to modify data on these volumes directly, as doing so can corrupt data or compromise redundancy.

## 2. Update hostname and network resolution

* **DNS or `/etc/hosts`**
  If the replacement node's IP address differs from that of the failed node, point the old node's hostname (for example, `rustfs-node-2.example.net`) to the new node's IP address so cluster nodes can still reach each other by the same name.

 ```bash
 # Example: Add or modify line in /etc/hosts
 192.168.1.12 rustfs-node-2.example.net
 ```

  Use `ping` or `nslookup` to verify that the hostname resolves to the new node.

## 3. Install and configure RustFS

* **Install the same version**
  Install the same RustFS version as the existing nodes, using the same installation method and directory. Make sure that startup scripts, environment variables, and configuration files (such as `/etc/default/rustfs`) are identical to those on the other nodes.

* **Check the configuration**

 * Check that `RUSTFS_VOLUMES` in `/etc/default/rustfs` is byte-for-byte identical to the other nodes, and that it covers the replacement node's hostname and port.
 * Make sure that all nodes use the same access keys and permission settings; otherwise, the replacement node will fail authentication and will not join the cluster.

## 4. Rejoin the cluster and trigger data healing

* **Start the service**

 ```bash
 systemctl start rustfs
 ```

  Alternatively, start RustFS with your own startup script. Then run `journalctl -u rustfs -f` to confirm that the replacement node has discovered its peer nodes and started healing.

* **Watch healing**
  Healing runs in the background once the node rejoins; no manual command is required. Watch its progress through the service logs on the replacement node, and check node and disk status in the RustFS Console:

 ```bash
 journalctl -u rustfs -f
 ```

* **Targeted healing scope**
  When a node goes offline and rejoins, RustFS heals only the affected node rather than rebalancing the entire cluster, avoiding unnecessary network and I/O overhead.

## 5. Follow-up checks and best practices

* **Monitoring and alerts**

 * During healing, monitor disk and network load to make sure the cluster still meets its read, write, and bandwidth requirements.
 * Configure alerts to notify your operations team if node healing fails or stalls.

* **Regular failure testing**
  Run regular node failure drills and practice the full recovery procedure so your team is familiar with the commands and incident response process.

* **Find the cause**
  Run detailed hardware diagnostics (for example, SMART data and BIOS logs) on nodes or drives that fail repeatedly, and put a preventive maintenance plan in place.

* **Escalation**
  For complex troubleshooting or recovery scenarios, contact the RustFS team or community support.

---

These steps replace a failed node and heal its data. Adapt the commands to your environment, and keep the configuration identical across nodes.
