---
title: "访问密钥管理"
description: "在 RustFS 控制台中创建和删除访问密钥。"
---

访问密钥是应用与工具连接 RustFS 进行身份认证和请求授权的凭证，常用于 API 和 SDK 场景。本页介绍如何在控制台中创建和删除访问密钥。

## 前置条件

- 已运行的 RustFS 实例，部署步骤请参阅[安装指南](../../installation/index.md)。

## 创建访问密钥

1. 登录 RustFS 控制台。
2. 在左侧导航栏中选择 **Access Keys（访问密钥）**。
3. 在访问密钥页面右上角，单击 **Add Access Key（添加访问密钥）**。
4. 输入密钥的 **Expiration（过期时间）**、**Name（名称）** 和 **Description（描述）**，然后选择 **Submit（提交）**。
5. （建议执行）在随后显示的页面中，选择 **Copy（复制）** 或 **Export（导出）** 保存访问密钥，以供后续使用。

![访问密钥列表页面](images/access_token_creation.png)

## 删除访问密钥

1. 登录 RustFS 控制台。
2. 在左侧导航栏中选择 **Access Keys**。
3. 在访问密钥页面中，勾选要删除的访问密钥。
4. 选择该访问密钥右侧的 **Delete（删除）**，或选择右上角的 **Delete Selected Items（删除所选项）**。

![删除访问密钥](images/access_token_deletion.png)