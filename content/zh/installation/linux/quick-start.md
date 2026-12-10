---
title: "快速入门"
description: "使用一键安装脚本部署 RustFS、登录控制台并上传第一个对象。"
---

本指南将带你从一台全新的 Linux 服务器起步，快速完成 RustFS 安装、登录控制台、创建存储桶及上传第一个对象。生产环境规划（多节点拓扑、硬件选型）请参阅[后续步骤](#next-steps)。

**前提条件**

- 支持 `systemd` 的 Linux 服务器（x86_64 或 aarch64），具备 root 或 sudo 权限
- 已安装 `unzip`，且具备公网访问权限以下载安装包
- 本机可连通服务器的 `9000`（S3 API）和 `9001`（控制台）端口
- 工作站上已安装 [`rc`](/operations/rc)，用于命令行验证流程

## 1. 安装并启动 RustFS

运行官方安装脚本：

```bash
curl -O https://rustfs.com/install_rustfs.sh && bash install_rustfs.sh
```

该脚本会将二进制文件安装到 `/usr/local/bin/rustfs`，注册并启动 `rustfs` systemd 服务。默认情况下，数据存储在 `/data/rustfs0`，服务监听 `9000`（S3 API）和 `9001`（控制台）端口；安装期间可按需调整数据路径和端口。安装成功后将输出类似如下摘要：

```text
RustFS has been installed and started successfully!
Service port: 9000,  Console port: 9001,  Data directory: /data/rustfs0

[SECURITY WARNING] Please change the default value for RUSTFS_ACCESS_KEY/RUSTFS_SECRET_KEY immediately ...
  Config file: /etc/default/rustfs
```

## 2. 设置凭证

生成的配置文件使用占位凭证。请将其替换为你自己的访问密钥和秘密密钥，然后重启服务：

```ini title="/etc/default/rustfs" {1,2}
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>   ; e.g. output of: openssl rand -base64 24
```

访问密钥请仅使用大写字母和数字。请勿直接将原始 Base64 输出用作 `RUSTFS_ACCESS_KEY`，其中可能包含的 `/` 字符会与 AWS Signature Version 4 凭证作用域冲突。详情请参阅[凭证管理](/operations/credentials)。

```bash
sudo systemctl restart rustfs
sudo systemctl status rustfs --no-pager   # should report: active (running)
```

:::warning[不要保留默认凭证]

若未设置 `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY`，服务将回退至内置默认值 `rustfsadmin` / `rustfsadmin`。该默认值仅适用于临时本地测试，严禁用于任何他人可访问的环境。

:::

## 3. 登录控制台

在浏览器中打开 `http://<server-ip>:9001`，使用步骤 2 中的访问密钥和秘密密钥登录。

![RustFS 控制台登录页面](./images/console.jpg)

## 4. 创建存储桶并上传文件

1. 在控制台首页点击 **Create Bucket（创建存储桶）**，输入名称（例如 `my-bucket`）并确认。
2. 打开存储桶，上传任意本地文件。
3. 点击已上传的对象查看详情。至此，对象存储服务已就绪。

习惯使用命令行？配置 [`rc`](/operations/rc) 后，可执行相同操作：

```bash
rc alias set rustfs http://<server-ip>:9000 <your-access-key> <your-secret-key>
rc bucket create rustfs/my-bucket
rc object copy /path/to/hello.txt rustfs/my-bucket/hello.txt
rc object list rustfs/my-bucket
```

```text
✓ Bucket 'rustfs/my-bucket' created successfully.
/path/to/hello.txt -> rustfs/my-bucket/hello.txt
```

<a id="mode"></a>

## 后续步骤 [#next-steps]

快速安装默认以**单节点单磁盘（SNSD）**模式运行 RustFS。该模式无冗余保护，仅适用于评估与开发。接下来你可以：

- **规划生产部署**：选择合适的拓扑并按对应指南操作：
  - [单节点单磁盘（SNSD）](./single-node-single-disk.md)：开发与小型工作负载
  - [单节点多磁盘（SNMD）](./single-node-multiple-disk.md)：单台服务器的磁盘级容错
  - [多节点多磁盘（MNMD）](./multiple-node-multiple-disk.md)：生产级高可用与扩展能力，部署前请完成[安装前检查清单](../requirement/checklists/index.md)
- **偏好容器化部署？** 请参阅[容器安装指南](../container/index.md)
- **接入应用程序**：参阅 [SDK 与示例](../../developer/sdk/index.md)
