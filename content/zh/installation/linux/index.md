---
title: "在 Linux 上安装 RustFS"
description: "选择 SNSD、SNMD 或 MNMD Linux 部署模式，并在一台或多台服务器上安装 RustFS。"
---

本节介绍如何在 Linux 服务器上安装 RustFS。如需一键快速体验，请参阅[快速入门](./quick-start.md)。如需手动安装，请从以下三种部署模式中选择。三种模式共用相同的[前提条件与服务配置](./prerequisites-and-service.md)，区别仅在于拓扑与卷配置。

:::warning[立即更改默认凭证]

安装后，请在 `/etc/default/rustfs` 中为 `RUSTFS_ACCESS_KEY` 和 `RUSTFS_SECRET_KEY` 设置唯一值。切勿在任一凭证中使用默认公开值 `rustfsadmin`。修改后，运行 `sudo systemctl restart rustfs` 重启服务。

:::

## 单节点单磁盘（SNSD）

一台服务器、一块数据盘。这是最简单的模式，不提供冗余，磁盘故障即导致数据丢失，需依赖外部备份。适用于开发、测试及小型非关键业务。

→ [单节点单磁盘安装](./single-node-single-disk.md)

## 单节点多磁盘（SNMD）

一台服务器、多块数据盘。纠删码将数据分片到不同磁盘，因此节点可以容忍有限数量的磁盘故障，但整台服务器故障仍会导致数据丢失。适用于在单台服务器上运行的中等规模非关键业务。

→ [单节点多磁盘安装](./single-node-multiple-disk.md)

## 多节点多磁盘（MNMD）

四台或更多服务器，每台配备一块或多块磁盘。纠删码跨服务器分布，同时提供磁盘级与节点级容错以及水平扩展能力，是生产工作负载的标准模式。

→ [多节点多磁盘安装](./multiple-node-multiple-disk.md)

## 投入生产前

部署到生产环境前，请逐项完成[安装前检查清单](../requirement/checklists/index.md)（涵盖硬件、网络、软件与安全）。非生产部署可跳过此步骤。
