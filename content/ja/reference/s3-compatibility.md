---
title: "S3 互換性マトリックス"
description: "RustFS 1.1.0 と 2026 年 8 月時点の Amazon S3 テストリストを比較します。"
---

RustFS は、テスト済みの Amazon S3 API のサブセットを実装しています。このマトリックスは、`rustfs/rustfs` で管理される実行対象の Ceph s3tests リストをまとめたもので、標準またはベンダー固有のすべての S3 動作を網羅するものではありません。

以下のスナップショットは、2026 年 8 月 9 日に RustFS コミット [`1e6f5f1e`](https://github.com/rustfs/rustfs/commit/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b) に対して検証しました。 以下の機能表はこのスナップショットに基づきます。リリース固有の動作と既知の不具合は、[1.1.0 のマトリックス](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/s3-compatibility-matrix.md)と[リリースノート](https://github.com/rustfs/rustfs/releases/tag/1.1.0)で確認できます。

## ステータスの凡例

| ステータス | 意味 |
| --- | --- |
| ✅ テスト済み | デフォルトまたはライフサイクルの互換性検証（ゲート）で検証済み |
| ❌ 未実装（予定） | 標準動作だが未実装として追跡中 |
| ⊘ 除外 | ベンダー固有、意図的に未サポート、またはデフォルトの互換性検証の対象外 |

## 実行対象のテストリスト

| リスト | 1e6f5f1e | 1.1.0 | 役割 |
| --- | ---: | ---: | --- |
| 実装済みテスト | [455](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/implemented_tests.txt) | [458](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/implemented_tests.txt) | デフォルトゲートで成功が期待される標準ケース |
| ライフサイクル動作テスト | [5](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/lifecycle_behavior_tests.txt) | [6](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/lifecycle_behavior_tests.txt) | 専用のライフサイクルゲートで実行する期限切れケース |
| 未実装テスト | [17](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/unimplemented_tests.txt) | [21](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/unimplemented_tests.txt) | 未実装のまま追跡している標準動作 |
| 除外テスト | [270](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/excluded_tests.txt) | [275](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/excluded_tests.txt) | RustFS の互換性検証をブロックしないケース |

件数は空行とコメントを除いたテストケースの数です。リストに含まれていても実行時に失敗する場合があります。

## バケット操作

| 機能 | ステータス | 範囲 |
| --- | --- | --- |
| バケットの作成、削除、一覧表示、状態確認 | ✅ テスト済み | 一般的なバケットライフサイクル操作 |
| バケットタグ | ✅ テスト済み | タグの設定、取得、削除 |
| バケットポリシー | ✅ テスト済み | ポリシーの設定、取得、削除 |
| パブリックアクセスブロック | ✅ テスト済み | 設定の追加、取得、削除 |
| 一部のバージョニング、オブジェクトロック、CORS、ライフサイクル動作 | ✅ テスト済み | 実装済みリストに含まれるケースのみ |
| バケットアクセスログ | ❌ 未実装（予定） | 未実装リストで追跡中 |
| バケット所有権コントロール | ❌ 未実装（予定） | 未実装リストで追跡中 |
| ACL 認可 | ⊘ 除外 | 意図的にサポートしない製品動作 |

## オブジェクト操作

| 機能 | ステータス | 範囲 |
| --- | --- | --- |
| オブジェクトのアップロード、取得、コピー、確認、削除 | ✅ テスト済み | 一般的なオブジェクト操作 |
| プレフィックス、区切り文字、マーカー、`max-keys` の一覧動作 | ✅ テスト済み | `ListObjects` と `ListObjectsV2` |
| 範囲読み取りと条件付き読み取り | ✅ テスト済み | 一部の HTTP Range と前提条件ケース |
| ユーザーメタデータとオブジェクトタグ | ✅ テスト済み | メタデータとタグの往復検証（書き込み後の読み取り） |
| 署名付き GET および PUT URL | ✅ テスト済み | 一部の署名とリクエストケース |
| SSE-C と一部の SSE-KMS 動作 | ✅ テスト済み | RustFS が管理するオブジェクトの往復検証（書き込み後の読み取り）のみ |
| POST Object フォームのチェックサム処理 | ❌ 未実装（予定） | 未実装リストで追跡中 |

これらのテストは RustFS が暗号化したオブジェクトを対象とします。MinIO のディスク形式とビルドの制約は[移行方法の比較表](./minio-migration.md)を参照してください。

## マルチパート操作

| 機能 | ステータス | 範囲 |
| --- | --- | --- |
| 作成、パートのアップロード、完了、中止 | ✅ テスト済み | マルチパートアップロードの主要ワークフロー |
| 一部のマルチパートコピー、チェックサム、オブジェクト属性動作 | ✅ テスト済み | 実装済みリストに含まれるケース |
| マルチパートアップロード一覧とパート検索のエッジケース | ⊘ 除外 | デフォルトの互換性検証の対象外 |

## 信頼できる情報源

リポジトリの [S3 互換性マトリックス](https://github.com/rustfs/rustfs/blob/main/docs/architecture/s3-compatibility-matrix.md) には、互換性検証（ゲート）と更新ルールが記載されています。[`scripts/s3-tests`](https://github.com/rustfs/rustfs/tree/main/scripts/s3-tests) 配下の実行対象ファイルが現在の結果を決定します。機能を変更した場合は、テストリストと 2 つの公開マトリックスを同時に更新してください。
