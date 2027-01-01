---
title: "S3-Kompatibilitätsmatrix"
description: "Vergleichen Sie die Amazon-S3-Testlisten von RustFS 1.1.0 mit dem Stand von August 2026."
---

RustFS implementiert eine getestete Teilmenge der Amazon-S3-API. Diese Matrix fasst die ausführbaren Ceph-s3tests-Listen im Repository `rustfs/rustfs` zusammen; sie erhebt keinen Anspruch auf vollständige Abdeckung aller standardmäßigen oder anbieterspezifischen S3-Verhaltensweisen.

Der folgende Stand wurde am 9. August 2026 gegen den RustFS-Commit [`1e6f5f1e`](https://github.com/rustfs/rustfs/commit/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b) geprüft. Die Funktionstabellen beziehen sich auf diesen Stand. Die [Matrix für 1.1.0](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/s3-compatibility-matrix.md) und die [Versionshinweise](https://github.com/rustfs/rustfs/releases/tag/1.1.0) beschreiben das Verhalten und bekannte Fehler dieser Version.

## Statuslegende

| Status | Bedeutung |
| --- | --- |
| ✅ Getestet | Von der standardmäßigen oder von der Lebenszyklus-Kompatibilitätsprüfung abgedeckt |
| ❌ Geplant | Als noch nicht implementiertes Standardverhalten erfasst |
| ⊘ Ausgeschlossen | Anbieterspezifisch, bewusst nicht unterstützt oder außerhalb der standardmäßigen Kompatibilitätsprüfung |

## Ausführbare Testlisten

| Liste | 1e6f5f1e | 1.1.0 | Aufgabe |
| --- | ---: | ---: | --- |
| Implementierte Tests | [455](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/implemented_tests.txt) | [458](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/implemented_tests.txt) | Standardfälle, die in der standardmäßigen Kompatibilitätsprüfung bestehen müssen |
| Lebenszyklus-Verhaltenstests | [5](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/lifecycle_behavior_tests.txt) | [6](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/lifecycle_behavior_tests.txt) | Ablauf-Fälle in der separaten Lebenszyklus-Kompatibilitätsprüfung |
| Nicht implementierte Tests | [17](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/unimplemented_tests.txt) | [21](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/unimplemented_tests.txt) | Standardverhalten, das weiterhin geplant ist |
| Ausgeschlossene Tests | [270](https://github.com/rustfs/rustfs/blob/1e6f5f1e35f188f28844a7f81361ccca4d5d0c7b/scripts/s3-tests/excluded_tests.txt) | [275](https://github.com/rustfs/rustfs/blob/1.1.0/scripts/s3-tests/excluded_tests.txt) | Fälle, die die RustFS-Kompatibilitätsprüfung nicht blockieren |

Die Anzahl der aufgeführten Testfälle schließt Leerzeilen und Kommentare aus. Aufgeführte Tests können bei der Ausführung fehlschlagen.

## Bucket-Operationen

| Funktion | Status | Umfang |
| --- | --- | --- |
| Buckets erstellen, löschen, auflisten und Metadaten abrufen (Head) | ✅ Getestet | Übliche Bucket-Lebenszyklusoperationen |
| Bucket-Tags | ✅ Getestet | Tags setzen, abrufen und löschen |
| Bucket-Richtlinien | ✅ Getestet | Richtlinien setzen, abrufen und löschen |
| Blockierung öffentlichen Zugriffs | ✅ Getestet | Konfiguration setzen, abrufen und löschen |
| Ausgewähltes Versionierungs-, Object-Lock-, CORS- und Lebenszyklusverhalten | ✅ Getestet | Nur Fälle aus den implementierten Listen |
| Bucket-Zugriffsprotokollierung | ❌ Geplant | In der nicht implementierten Liste erfasst |
| Bucket-Eigentümersteuerung | ❌ Geplant | In der nicht implementierten Liste erfasst |
| ACL-Autorisierung | ⊘ Ausgeschlossen | Bewusst nicht unterstütztes Produktverhalten |

## Objektoperationen

| Funktion | Status | Umfang |
| --- | --- | --- |
| Objekte hochladen, abrufen, kopieren, Metadaten abrufen und löschen | ✅ Getestet | Übliche Objektoperationen |
| Listenverhalten für Präfix, Trennzeichen, Marker und `max-keys` | ✅ Getestet | `ListObjects` und `ListObjectsV2` |
| Bereichs- und bedingte Lesezugriffe | ✅ Getestet | Ausgewählte HTTP-Range- und Vorbedingungsfälle |
| Benutzermetadaten und Objekt-Tags | ✅ Getestet | Schreiben und erneutes Lesen (Roundtrip) von Metadaten und Tags |
| Vorsignierte GET- und PUT-URLs | ✅ Getestet | Ausgewählte Signatur- und Anfragefälle |
| SSE-C und ausgewähltes SSE-KMS-Verhalten | ✅ Getestet | Nur Schreib- und Lese-Roundtrips für von RustFS verwaltete Objekte |
| Prüfsummen bei POST-Object-Formularuploads | ❌ Geplant | In der nicht implementierten Liste erfasst |

Diese Tests betreffen von RustFS verschlüsselte Objekte. Die [Entscheidungstabelle zur Migration](./minio-migration.md) beschreibt MinIO-Laufwerksformate und Einschränkungen der Builds.

## Mehrteilige Uploads

| Funktion | Status | Umfang |
| --- | --- | --- |
| Erstellen, Teile hochladen, abschließen und abbrechen | ✅ Getestet | Kernablauf eines mehrteiligen Uploads |
| Ausgewähltes Multipart-Kopier-, Prüfsummen- und Objektattributverhalten | ✅ Getestet | Fälle aus der implementierten Liste |
| Auflistung mehrteiliger Uploads und Grenzfälle beim Teileabruf | ⊘ Ausgeschlossen | Nicht Teil der standardmäßigen Kompatibilitätsprüfung |

## Verbindliche Quellen

Die [S3-Kompatibilitätsmatrix](https://github.com/rustfs/rustfs/blob/main/docs/architecture/s3-compatibility-matrix.md) im Repository erläutert die Kompatibilitätsprüfung (Compatibility Gate) und ihre Aktualisierungsregel. Die ausführbaren Dateien unter [`scripts/s3-tests`](https://github.com/rustfs/rustfs/tree/main/scripts/s3-tests) bestimmen das aktuelle Ergebnis. Wenn sich eine Funktion ändert, müssen Testlisten und beide veröffentlichten Matrizen gemeinsam aktualisiert werden.
