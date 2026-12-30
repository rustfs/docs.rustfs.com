---
title: "オブジェクトスキャン"
description: "RustFS のバックグラウンドスキャナー、ビットロット検査サイクル、およびスキャンの稼働状況を確認するメトリクスを制御する方法を説明します。"
---

バックグラウンドスキャナーはバケットとドライブを走査し、使用量データを記録し、修復が必要なオブジェクトをデータ修復のキューに登録します。これとは別のサイクルで、より深いビットロット検査も実行されます。このページでは、スキャナーの役割、スキャン速度の抑え方、および稼働状況を確認するためのメトリクスについて説明します。

## スキャナーの役割

各サイクルで、スキャナーはオブジェクトとディレクトリを巡回して使用量データを更新します。修復が必要なストレージを検出すると、そのオブジェクトをデータ修復のキューに登録します。データ修復は独自のスケジュールで実行されます。再構築されたデータの書き戻し方法については、[ノードのデータ修復](/ja/operations/high-availability/node-healing) を参照してください。

深いビットロット検査には別の間隔が使用されます。`RUSTFS_SCANNER_BITROT_CYCLE_SECS` の既定値は `2592000`（30 日）です。`0`、`true`、または `on` を設定するとすべてのサイクルで深い検査が実行され、`false` または `off` を設定すると深い検査が無効になります。

読み取り処理時にも破損を検出して修復処理を投入することがあります。この経路はバックグラウンドサイクルとは別です。

## スキャン速度を制御する

`RUSTFS_SCANNER_SPEED` でプリセット（`fastest`、`fast`、`default`、`slow`、`slowest`）を選択します。プリセットにより、オブジェクト間の待機時間、最大待機時間、サイクル間隔が決まります。個別の値を上書きする場合は、次の環境変数を設定します。

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `RUSTFS_SCANNER_DELAY` | プリセット | 待機時間の乗数（例: `30.0`） |
| `RUSTFS_SCANNER_MAX_WAIT_SECS` | プリセット | 最大待機時間（秒） |
| `RUSTFS_SCANNER_CYCLE` | プリセット | サイクル間隔（秒。上書き例: `3600`） |
| `RUSTFS_SCANNER_IDLE_MODE` | `true` | `true` の場合、スキャナーが自身の処理速度を抑制 |

サイクル予算、起動遅延、同時実行数の上限については、[環境変数リファレンス](/ja/reference/environment-variables) に一覧があります。

## スキャンを監視する

OpenTelemetry エクスポートを有効にしている場合は、[オブザーバビリティ](/ja/operations/observability) に記載されているスキャナーメトリクスを使用します。

- `rustfs_scanner_cycles_total`: 完了したサイクル数を結果ラベル付きでカウントします。
- `rustfs_scanner_objects_scanned_total`: 走査したオブジェクト数をカウントします。
- `rustfs_scanner_inline_heal_total`: スキャナーがデータ修復キューに登録したオブジェクト数をカウントします。
- `rustfs_scanner_cycle_duration_seconds`: 直近に完了したサイクルの所要時間です。

`rustfs_scanner_cycles_total` が増加しない場合は、スキャナーが停滞しているとみなし、オブザーバビリティページに記載のアラート指針に従ってください。ドライブごとのオンライン状態は専用のスキャナーメトリクスではなく、Console および `rc admin info disk local` で確認できます。

## 次のステップ

- [故障したドライブを交換する](/ja/troubleshooting/driver)
- [障害が発生したノードを復旧する](/ja/troubleshooting/node)
- [データ修復を監視する](/ja/operations/high-availability/node-healing)
