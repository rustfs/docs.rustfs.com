---
title: "Jenkins"
description: "Artifact Manager on S3 プラグインを使い、Jenkins のビルドアーティファクトを RustFS に保存します。"
---

このガイドでは、自動化サーバーである [Jenkins](https://github.com/jenkinsci/jenkins) を、Artifact Manager on S3 プラグイン経由で **RustFS** に接続します。プラグインをインストールした Jenkins を起動し、アーティファクトマネージャーの保存先に RustFS バケットを指定したうえで、アーティファクトをアーカイブするジョブを実行し、RustFS に保存されることを確認します。この手順は `jenkins/jenkins:lts-jdk17`（Jenkins 2.5xx LTS）と `rustfs/rustfs-x86-musl:v2.3.1` で検証済みです。

Docker が必要です。このデプロイはローカルでの統合テストを目的としており、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Dev["Developer"] -->|"trigger build"| J["Jenkins :8080"]
	J -->|"archiveArtifacts"| RustFS["RustFS :9000"]
```

プラグインが有効な場合、標準の `archiveArtifacts` ステップ（または `stash` / `unstash`）でアーティファクトを公開するすべてのジョブは、コントローラーのディスクではなく、設定したプレフィックス配下の `jenkins-artifacts` バケットへアップロードします。

## 1. プロジェクトファイルを作成する

先にバケットを作成します。プラグインはバケットを検証しますが、作成はしません。

```bash
rc alias set rustfs http://<your-rustfs-endpoint>:9000 <your-access-key> <your-secret-key>
rc mb rustfs/jenkins-artifacts
```

Jenkins LTS イメージにプラグインをインストールする Dockerfile を作成します。

```dockerfile title="Dockerfile"
FROM jenkins/jenkins:lts-jdk17
USER root
RUN jenkins-plugin-cli --plugins artifact-manager-s3 aws-credentials
USER jenkins
```

`artifact-manager-s3` プラグインは必要な AWS 認証情報サポートを依存関係として含みますが、`aws-credentials` を明示的に指定しておくことで、対象の認証情報タイプを確実に利用できます。

RustFS と同じ Docker ネットワーク上で Jenkins をビルドして起動します。

```bash
docker build -t jenkins-rustfs .
docker run -d --name jenkins --network oo-rustfs_default \
  -p 8080:8080 -v jenkins-home:/var/jenkins_home jenkins-rustfs
```

セットアップウィザードを完了し、AWS 認証情報を作成します。**Manage Jenkins**（Jenkins の管理）→ **Credentials**（認証情報）→ **global** → **Add Credentials**（認証情報の追加）を開き、種類は **AWS Credential**、ID は `rustfs-creds` とし、RustFS のアクセスキーとシークレットキーを入力します。

## 2. アーティファクトマネージャーを設定する

`aws-global-configuration` プラグインの **Manage Jenkins → AWS Configuration**（AWS 設定）を開き、次を設定します。

- **Region name**（リージョン名）: `us-east-1`
- **Credentials**: `rustfs-creds`

**Manage Jenkins → System**（システム設定）を開き、**Artifact Management for Builds**（ビルドのアーティファクト管理）を探します。**Cloud Provider Amazon S3** を選び、S3 設定に次を入力します。

- **S3 Bucket Name**（S3 バケット名）: `jenkins-artifacts`
- **S3 Bucket Region**（S3 バケットのリージョン）: `us-east-1`
- **Base Prefix**（ベースプレフィックス）: `artifacts/`
- **Custom Endpoint**（カスタムエンドポイント）: `<your-rustfs-endpoint>:9000`（Compose ネットワーク内の例は `rustfs:9000`）
- **Custom Signing Region**（カスタム署名リージョン）: `us-east-1`
- **Use Path Style URL**（パススタイル URL を使用）: 有効
- **Use Insecure HTTP**（非セキュア HTTP を使用）: 有効
- **Disable Session Token**（セッショントークンを無効化）: 有効

TLS を使用しない非 AWS エンドポイントでは、パススタイルアクセスと平文 HTTP が必要です。セッショントークンを無効化すると、プラグインによる AWS STS の呼び出しを防げます（静的なアクセスキーのペアでは STS リクエストに応答できません）。**Validate S3 Bucket configuration**（S3 バケット設定の検証）をクリックして設定を確認し、保存します。

## 3. アーティファクトをアーカイブするジョブを実行する

ファイルを生成してアーカイブするフリースタイルジョブ（またはパイプライン）を作成します。

```groovy
pipeline {
    agent any
    stages {
        stage('Build') {
            steps {
                sh 'echo "jenkins artifact stored on rustfs" > report.txt'
            }
        }
    }
    post {
        always {
            archiveArtifacts 'report.txt'
        }
    }
}
```

ビルドを実行し、完了を待ちます。アーティファクトのアップロードは透過的に RustFS へ送られるため、ジョブ設定に S3 関連の記述は不要です。

## 4. RustFS 内のオブジェクトを確認する

バケット内のオブジェクトを一覧表示します。

```bash
rc ls rustfs/jenkins-artifacts/ -r
```

アーティファクトはプレフィックス配下に、ジョブとビルド番号で整理されて保存されます。

```text
artifacts/s3-artifacts-demo/3/artifacts/report.txt
```

![RustFS Console に保存された Jenkins のアーティファクト](./images/rustfs-jenkins-artifacts.png)

ビルドページからアーティファクトをダウンロードすると、RustFS から読み込まれます。

## 5. デプロイを停止またはリセットする

データを残したまま Jenkins を停止します。

```bash
docker rm -f jenkins
```

アーティファクトは `jenkins-artifacts` バケットに残ります。削除するにはバケットを削除します。

```bash
rc rb rustfs/jenkins-artifacts --force
```

## トラブルシューティング

### `StsException: The security token included in the request is invalid`

プラグインはセッション認証情報を取得するために AWS STS を呼び出しています。S3 設定で **Disable Session Token** を有効にします。静的なアクセスキーのペアでは STS 呼び出しに対応できません。

### `UnknownHostException: jenkins-artifacts.rustfs`

プラグインは仮想ホスト形式を使っています。**Use Path Style URL** を有効にします。RustFS はホスト名ではなく URL パスからバケットを解決します。

### `No valid session credentials` または空の認証情報エラー

S3 バケット設定を使う**前に**、AWS Configuration ページで認証情報を選択して保存していること、および認証情報 ID が作成したものと一致することを確認します。

## 次のステップ

- 追加の Jenkins 連携を採用する前に、[S3 互換性ノート](/ja/administration/protocols/s3)を確認します。
- 本番環境向けの専用認証情報は、[アクセスキー管理](/ja/security-compliance/iam/access-token)で作成します。
- stash のサポートやクリーンアップのオプションについては、[Artifact Manager on S3 プラグインのドキュメント](https://plugins.jenkins.io/artifact-manager-s3/)を参照してください。
