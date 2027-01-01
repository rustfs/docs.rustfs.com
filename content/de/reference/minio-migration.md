---
title: "Migration von MinIO zu RustFS"
description: "Wählen Sie für RustFS 1.1.0 zwischen einer S3-Kopie, einer bedarfsgesteuerten Migration und einem Test mit vorhandenen Laufwerken."
---

Wenn Sie den Wechsel zu **RustFS 1.1.0** rückgängig machen können müssen, empfehlen wir eine Kopie über S3 auf getrennten Speicher. Erfassen Sie die genaue MinIO-Version, den Image-Digest oder Build der Zieldatei, die Speicherpoolstruktur, die Verschlüsselung und die Versionshistorie.

## Migrationsweg wählen [#decision-table]

| Quelle und Anforderungen | Vorgehen für RustFS 1.1.0 | Prüfung |
| --- | --- | --- |
| MinIO stellt die benötigten Objekte über S3 bereit | Über die [S3-API](./s3-compatibility.md) auf einen separaten Cluster kopieren | Vergleichen Sie Objektschlüssel, Größen, Prüfsummen und Lesezugriffe der Anwendung. Planen Sie alte Versionen, Löschmarkierungen, Aufbewahrung, Richtlinien und Identitäten gesondert ein. |
| Abruf beim ersten Lesen oder per Backfill | [On-demand Migration](../administration/data/bucket/on-demand-migration.md) in einen leeren Bucket | Halten Sie Änderungen an der Quelle an oder gleichen Sie sie ab. Lokale Objekte folgen der Quelle nicht mehr. RustFS schreibt Änderungen nicht zurück. |
| Unverschlüsselte MinIO-Laufwerke mit Metadatenversion 1–3 in `xl.meta` | `default` und `full` können diese Metadaten lesen | Testen Sie eine isolierte Kopie. Prüfen Sie alle [Erasure Sets](./distributed-architecture.md). [RustFS 1.1.0](https://github.com/rustfs/rustfs/releases/tag/1.1.0) verlangt in allen Speicherpools gleich breite Sets. |
| Serverseitig verschlüsselte MinIO-Objekte oder mit dem integrierten statischen KMS verschlüsselte IAM-Einträge | Standard-Builds können diese verschlüsselten Objekte oder Identitäten nicht direkt importieren | Kopieren Sie möglichst über einen autorisierten S3-Zugriff. Prüfen Sie die Leserechte an der Quelle und die Verschlüsselung am Ziel. |
| Ausgelagerte Objekte, unbekannter Build oder ungeprüfte Quellversion | Direkte Wiederverwendung der Laufwerke ungeprüft | Lassen Sie die Quelle unverändert. Testen Sie Abruf und Wiederherstellung vor dem Wechsel. |

## Builds und Testumfang

Die [Formatspezifikation für 1.1.0](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/minio-file-format-compat.md) beschreibt einen separaten Build mit `m-compatible`. Die veröffentlichten Binärdateien und Images enthalten diese Funktion nicht. Zum Lesen von SSE-S3 und SSE-KMS benötigt dieser Build den statischen Hauptschlüssel von MinIO. Für SSE-C ist der Kundenschlüssel erforderlich. Hier liegen nur Unit-Tests vor. Keine Variante unterstützt den direkten Import von Objekten, die über KES, ein KMS-Plugin oder MinKMS verschlüsselt wurden.

Die [Testumgebung](https://github.com/rustfs/rustfs/blob/1.1.0/crates/rio-v2/tests/minio_fixture_lab/README.md) verwendet MinIO `RELEASE.2025-09-07T16-13-09Z`. Die Ergebnisse gelten nur für die geprüften Daten und Builds. Testen Sie Ihre eigene Topologie, die Anmeldedaten und die Arbeitslast getrennt.

## Umschaltung und Rückkehr

Halten Sie Schreibzugriffe an und gleichen Sie letzte Änderungen ab. Prüfen Sie die Wiederherstellung aus der Sicherung und testen Sie Ihre Anwendungen, bevor Sie die Endpunkte wechseln. Behalten Sie die ursprüngliche MinIO-Installation bei. Gleichen Sie nach Schreibzugriffen auf RustFS neue Daten und Löschungen ab, bevor Sie Clients zurückschalten. Starten Sie MinIO zur Rückkehr niemals auf Laufwerken, die RustFS verändert hat.
