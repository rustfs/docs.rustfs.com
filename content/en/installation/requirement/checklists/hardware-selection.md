---
title: Hardware Selection
description: Compare minimum and recommended hardware for RustFS test and production environments.
---

Use the tables below to compare baseline hardware requirements for RustFS test and production environments.

## Test environment

Minimum requirements for testing:

| Component | Requirement |
| - | - |
| CPU | 1 core+ |
| Architecture | x86, ARM |
| Memory | 1 GB+ |
| Storage | HDD or SSD |
| Docker | Supported |
| Network | Local or offline |
| OS | Windows, Linux, macOS |
| Load Balancing | None |
| Nodes | 1 |

## Production environment

The Windows version of RustFS is intended for development and debugging only and is **not recommended for production deployments**. We recommend [Linux](/en/installation/linux) for production workloads.

| Component | Requirement |
| - | - |
| CPU | 2× 12+ cores |
| Architecture | x86, ARM, and others |
| Memory | 64 GB+ |
| Storage | SSD recommended |
| Network | 10 Gbps+ |
| OS | Linux (Recommended) |
| Load Balancing | Recommended |
| Nodes | 4+ |

## Professional services

For help sizing complex deployments, email hello@rustfs.com.
