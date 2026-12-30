---
title: "Objekt-Scanner"
description: "Steuern Sie den Hintergrund-Scanner von RustFS, seinen Bit-Rot-Zyklus und die Metriken, die zeigen, dass Scans weiterhin laufen."
---

Der Hintergrund-Scanner durchläuft Buckets und Datenträger, erfasst die Speichernutzung und kann Objekte für die Datenwiederherstellung (Healing) einreihen. Ein separater Zyklus führt tiefergehende Bit-Rot-Prüfungen aus. Auf dieser Seite erfahren Sie, welche Aufgaben der Scanner übernimmt, wie Sie ihn drosseln und anhand welcher Metriken Sie erkennen, dass er weiterhin läuft.

## Aufgaben des Scanners

Bei jedem Durchlauf besucht der Scanner Objekte und Verzeichnisse und aktualisiert die Nutzungsdaten. Stellt er fest, dass Speicherbereiche repariert werden müssen, kann er das betroffene Objekt für das Healing einreihen. Das Healing läuft nach einem eigenen Zeitplan. Wie rekonstruierte Daten zurückgeschrieben werden, beschreibt [Knoten-Wiederherstellung](/de/operations/high-availability/node-healing).

Tiefergehende Bit-Rot-Scans nutzen ein eigenes Intervall. `RUSTFS_SCANNER_BITROT_CYCLE_SECS` ist standardmäßig auf `2592000` (30 Tage) eingestellt. Setzen Sie den Wert auf `0`, `true` oder `on`, damit jeder Zyklus ein vollständiger Bit-Rot-Scan ist, oder auf `false` bzw. `off`, um tiefe Scans zu deaktivieren.

Auch Lesevorgänge können Beschädigungen erkennen und Reparaturaufträge auslösen. Dieser Pfad ist unabhängig vom Hintergrundzyklus.

## Scan-Geschwindigkeit steuern

`RUSTFS_SCANNER_SPEED` wählt ein Profil aus: `fastest`, `fast`, `default`, `slow` oder `slowest`. Das Profil bestimmt die Pausenzeit des Scanners zwischen Objekten, die maximale Wartezeit und das Zyklusintervall. Einzelne Werte lassen sich gezielt überschreiben:

| Variable | Standard | Zweck |
| --- | --- | --- |
| `RUSTFS_SCANNER_DELAY` | Profil | Pausen-Multiplikator, zum Beispiel `30.0` |
| `RUSTFS_SCANNER_MAX_WAIT_SECS` | Profil | Maximale Wartezeit in Sekunden |
| `RUSTFS_SCANNER_CYCLE` | Profil | Zyklusintervall in Sekunden. Ein Beispiel für eine Überschreibung ist `3600` |
| `RUSTFS_SCANNER_IDLE_MODE` | `true` | Bei `true` drosselt sich der Scanner selbst |

Zyklusbudgets, Startverzögerung und Parallelitätsgrenzen sind in der [Referenz der Umgebungsvariablen](/de/reference/environment-variables) aufgeführt.

## Scans überwachen

Wenn der OpenTelemetry-Export aktiviert ist, verwenden Sie die unter [Observability](/de/operations/observability) dokumentierten Scanner-Metriken:

- `rustfs_scanner_cycles_total` zählt abgeschlossene Zyklen und ist nach Ergebnis gelabelt.
- `rustfs_scanner_objects_scanned_total` zählt die geprüften Objekte.
- `rustfs_scanner_inline_heal_total` zählt Objekte, die der Scanner für das Healing eingereiht hat.
- `rustfs_scanner_cycle_duration_seconds` gibt die Dauer des zuletzt abgeschlossenen Zyklus an.

Wenn `rustfs_scanner_cycles_total` nicht weiter ansteigt, betrachten Sie den Scanner als blockiert und folgen Sie dem Alarmhinweis auf dieser Seite. Der Online-Status einzelner Datenträger wird in der Console und mit `rc admin info disk local` angezeigt, nicht als eigene Scanner-Metrik.

## Nächste Schritte

- [Ausgefallenen Datenträger ersetzen](/de/troubleshooting/driver)
- [Ausgefallenen Knoten wiederherstellen](/de/troubleshooting/node)
- [Healing überwachen](/de/operations/high-availability/node-healing)
