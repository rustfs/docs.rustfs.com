---
title: "Verteilte Speicherarchitektur von RustFS"
description: "Erfahren Sie, wie RustFS Objekte platziert, Fragmente verteilt und Lese- und Schreibquoren bestimmt."
---

Ein **RustFS**-Cluster fasst Laufwerke in Speicherpools zusammen. Jeder Speicherpool enthält mindestens ein Erasure Set. RustFS 1.1.0 verlangt in allen Sets des Clusters dieselbe Anzahl an Laufwerken. Die Anzahl der Sets je Speicherpool kann variieren.

## Platzierung von Objekten und Fragmenten

Innerhalb eines Speicherpools ordnet RustFS den Objektschlüssel einem Set zu. Das Erasure Coding nach Reed–Solomon zerlegt jeden Block in Datenfragmente und ergänzt Paritätsfragmente. Eine separate Zuordnung verteilt die Fragmente auf die Laufwerke des Sets. RustFS speichert die Verteilung in `xl.meta` und rekonstruiert damit fehlende Fragmente beim Lesen und bei der Datenwiederherstellung.

## Beispiel mit vier Laufwerken

Bei vier Laufwerken und `EC:2` besteht jeder Block aus zwei Daten- und zwei Paritätsfragmenten. Zwei beliebige gültige Fragmente desselben Blocks reichen zur Rekonstruktion aus. Da beide Anzahlen gleich sind, erfordert das reguläre Schreibquorum drei Laufwerke. Beim Ausfall zweier Laufwerke lassen sich Daten unter Umständen noch wiederherstellen, während für neue Schreibvorgänge das Quorum fehlt.

Zählen Sie ausgefallene Laufwerke je Set. Ein einzelner Knotenausfall kann mehrere Laufwerke desselben Sets betreffen. Prüfen Sie vor der Wahl der Topologie [Set-Größe und Parität](../installation/requirement/ec-configuration.md).

Siehe [Platzierungsregeln](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/placement-repair-invariants.md) und [Spezifikation für Erasure Coding](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/erasure-coding.md) für RustFS 1.1.0.

## Hybrider Speicher und Multi-Cloud-Speicher [#hybrid-cloud]

Legen Sie fest, wie Daten zwischen einem lokalen Cluster und einer Cloud-Installation übertragen werden. Mit der [On-demand Migration](../administration/data/bucket/on-demand-migration.md) rufen Sie fehlende Objekte von einer entfernten Quelle ab. Für eine zweite Kopie ausgewählter Versionen aktivieren Sie auf beiden Seiten die Versionierung und konfigurieren die [Bucket-Replikation](../administration/data/bucket/replication.md). Prüfen Sie vor einem Failover den Replikationsrückstand. Zur Synchronisierung von Konfiguration und Identitäten zwischen RustFS-Installationen prüfen Sie die [Site-Replikation](../operations/high-availability/site-replication.md).
