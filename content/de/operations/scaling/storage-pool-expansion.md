---
title: "RustFS-Speicherpool erweitern"
description: "Fügen Sie einem RustFS-Cluster einen Speicherpool hinzu und prüfen Sie die erweiterte Topologie über die Console oder mit rc."
---

Fügen Sie einem **RustFS**-Cluster unter Linux mit systemd einen Speicherpool hinzu. Wählen Sie entweder die **Kalterweiterung** mit einem koordinierten Neustart und kurzer Unterbrechung oder die **Online-Erweiterung (Beta)**, bei der der Cluster weiterhin S3-Anfragen verarbeitet.

## Stripe-Breite und Parität abgleichen

**Alle drei Einstellungen müssen in neuen und bestehenden Speicherpools übereinstimmen.** Prüfen Sie auch bei automatischer Auswahl die effektiven Werte. Die Stripe-Breite zählt die Laufwerke pro Erasure Set, nicht pro Speicherpool. Die neuen Laufwerke müssen vollständige Sets dieser Breite bilden.

| Umgebungsvariable | Abzugleichender Wert | Beispiel |
| --- | --- | --- |
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | Laufwerke pro Erasure Set | `4` |
| `RUSTFS_STORAGE_CLASS_STANDARD` | Paritätsfragmente für `STANDARD` | `EC:2` |
| `RUSTFS_STORAGE_CLASS_RRS` | Paritätsfragmente für `REDUCED_REDUNDANCY` | `EC:1` |

Prüfen Sie das aktive Layout in der Console und vergleichen Sie die Startkonfiguration mit der [Konfiguration für Erasure Coding (EC)](../../installation/requirement/ec-configuration.md). Passen Sie das bestehende Layout nicht an das Beispiel an. Sichern Sie wichtige Daten und Konfigurationen, notieren Sie Speicherpools und Kapazitäten und prüfen Sie Clusterzustand, DNS, Zeitsynchronisierung und die Erreichbarkeit der Knoten untereinander auf Port `9000`.

## Laufwerke und Dienst für beide Verfahren vorbereiten

Im Beispiel kommt zu `rustfs-node1` (Pool 0) der Knoten `rustfs-node2` (Pool 1) hinzu. Jeder Knoten hat vier Laufwerke. Führen Sie diese Schritte für beide Verfahren **nur auf dem neuen Knoten** aus.

### Vier leere Laufwerke vorbereiten

Prüfen Sie die Seriennummern mit `lsblk -o NAME,SERIAL,SIZE,FSTYPE,MOUNTPOINTS`. Formatieren Sie gemäß der [Linux-Anleitung](../../installation/linux/prerequisites-and-service.md) **nur die neuen, leeren Laufwerke** mit XFS und binden Sie jedes über `/etc/fstab` dauerhaft in ein eigenes Verzeichnis ein. Prüfen Sie, dass vier verschiedene Geräte eingebunden sind und die Verzeichnisse nicht auf dem Root-Dateisystem liegen:

```bash
for path in /data/rustfs{1..4}; do
  findmnt --mountpoint "$path" -o SOURCE,TARGET,FSTYPE,OPTIONS || break
done
```

### Dienst installieren, aber noch nicht starten

Installieren Sie dieselbe RustFS-Version wie auf Pool 0 und [richten Sie die systemd-Unit ein](../../installation/linux/prerequisites-and-service.md). Gewähren Sie dem Dienstkonto Lese- und Schreibzugriff auf alle vier Einhängepunkte. Führen Sie `sudo systemctl daemon-reload` aus und prüfen Sie, dass `systemctl is-active rustfs` den Status `inactive` meldet. Übernehmen Sie Zugangsdaten und EC-Einstellungen des Clusters. Tragen Sie die **vollständige Zieltopologie** in die Startdatei des neuen Knotens ein:

```ini title="/etc/default/rustfs"
RUSTFS_VOLUMES="http://rustfs-node1:9000/data/rustfs{1...4}/mnmd http://rustfs-node2:9000/data/rustfs{1...4}/mnmd"
```

:::warning[Keine separate Bereitstellung initialisieren]

Lassen Sie alle bisherigen Ausdrücke und ihre Reihenfolge unverändert. Hängen Sie den neuen Ausdruck nach einem Leerzeichen an. Starten Sie den neuen Knoten nie allein mit seinen eigenen Laufwerken. Eine abweichende Deployment-ID kann den Beitritt verhindern.

:::

## Kalterweiterung

```mermaid
flowchart LR
  A["rustfs-node1: stop"] --> B["RUSTFS_VOLUMES: 0 + 1"]
  B --> C["rustfs-node1: start"]
  B --> D["rustfs-node2: start"]
  C --> E["Pools 0 and 1 online"]
  D --> E
```

1. Bereiten Sie Laufwerke und Dienst wie oben beschrieben vor. Unterbrechen Sie den Clientverkehr und führen Sie auf **allen bisherigen Knoten** `sudo systemctl stop rustfs` aus. Damit beginnt die Ausfallzeit.
2. Aktualisieren Sie `/etc/default/rustfs` auf jedem bisherigen Knoten. Vergleichen Sie den vollständigen Wert von `RUSTFS_VOLUMES` und alle drei Layout-Einstellungen mit dem neuen Knoten.
3. Führen Sie `sudo systemctl start rustfs` auf **allen bisherigen und neuen Knoten** gleichzeitig aus. Warten Sie nicht auf die Bereitschaft eines einzelnen Knotens.
4. Prüfen Sie, dass `systemctl is-active rustfs` überall `active` meldet. Führen Sie die folgenden Pool- und S3-Prüfungen durch, bevor Sie den Clientverkehr wieder zulassen.

## Online-Erweiterung (Beta)

Bereiten Sie Laufwerke und Dienst wie oben beschrieben vor. **Lassen Sie die bisherigen Knoten weiterlaufen.** Verwenden Sie eine Version mit **Cluster Management > Pool Management > Expansion** in der Console. Bei direkter Eingabe über die Console benötigt RustFS Schreibzugriff auf die Startdatei (`/etc/default/rustfs` oder den Pfad aus `RUSTFS_CONFIG_FILE`), um die Änderung zu speichern.

```mermaid
sequenceDiagram
    participant C as Console
    participant A as rustfs-node1
    participant B as rustfs-node2
    C->>A: Enter Maintenance Mode
    B->>A: Join (0 + 1)
    Note over B: Standby
    C->>A: Check Configuration
    C->>A: Run Preflight Check
    A->>B: Preflight
    B-->>A: Ready for hot reload
    C->>A: Exit Maintenance & Hot-Reload
    A->>B: Activate
    A-->>C: Pools 0 and 1 online
```

1. Wählen Sie im bestehenden Cluster **Enter Maintenance Mode**. S3-Lese- und Schreibzugriffe laufen weiter. Die Topologie ist gesperrt, sodass Sie weder eine Neuverteilung noch eine Außerbetriebnahme starten können.
2. Starten Sie **nur den neuen Knoten** mit der vollständigen Zielkonfiguration: `sudo systemctl start --no-block rustfs`. Er wartet im Standby auf die Aktivierung. Verfolgen Sie den Start mit `sudo journalctl -u rustfs -f`. Nehmen Sie ihn noch nicht in den Load Balancer auf.
3. Geben Sie unter **Target Storage Pool Configuration** in **Target RUSTFS_VOLUMES** die vollständige, durch Leerzeichen getrennte Liste ein. Kopieren Sie nur den Inhalt zwischen den Anführungszeichen, nicht die Zuweisung oder nur den neuen Pool.
4. Wählen Sie **Check Configuration**, dann **Run Preflight Check**. Beheben Sie gemeldete Abweichungen oder warten Sie auf die Initialisierung der Laufwerke und wiederholen Sie beide Prüfungen. Fahren Sie erst fort, wenn alle Knoten zum Neuladen bereit sind.
5. Wählen Sie **Exit Maintenance & Hot-Reload**. Prüfen Sie, dass der Wartungsmodus beendet ist und alle Startdateien den erweiterten Wert für `RUSTFS_VOLUMES` enthalten. Führen Sie die folgenden Prüfungen durch, bevor Sie Anfragen an den neuen Knoten leiten.

## Ergebnis beider Verfahren prüfen

Prüfen Sie unter **Pool Management**, dass beide Pools aktiv und online sowie alle acht Laufwerke online sind und die Kapazität wie geplant gestiegen ist. Ältere Versionen der Console zeigen Poolanzahl und Kapazität auch unter **Rebalance**.

![Ansicht Rebalance mit zwei Speicherpools und ihrer Gesamtkapazität](./images/pool-expansion-console.png)

Richten Sie in [`rc`](../rc.mdx) den Alias `rustfs` für Ihren üblichen S3-Endpunkt ein. Vergleichen Sie die Liste mit dem Ausgangszustand und prüfen Sie den neuen Pool anhand seiner bei null beginnenden ID (hier `1`):

```bash
rc admin pool list rustfs
rc admin pool status rustfs 1 --by-id
```

Lesen Sie ein bekanntes Objekt aus der Zeit vor der Erweiterung. Testen Sie dann in einem leeren Arbeitsverzeichnis den Upload und Download mit einem vorhandenen Test-Bucket mit Lese- und Schreibzugriff:

```bash
key="rustfs/my-bucket/expansion-$(date +%s)/hello.txt"
printf 'RustFS pool expansion\n' > hello.txt
rc cp ./hello.txt "$key" &&
  rc cp "$key" ./downloaded.txt &&
  cmp hello.txt downloaded.txt
```

Bei identischem Inhalt endet `cmp` ohne Ausgabe mit Status `0`. Dies bestätigt den S3-Zugriff, nicht die Platzierung im neuen Pool.

## Nächste Schritte

Bestehende Objekte bleiben bis zur [Neuverteilung](./data-rebalancing.md) in ihren bisherigen Pools. `rc admin expand` steuert die Neuverteilung und legt keine Pools an. Verwenden Sie für Kubernetes die [Helm-Poolkonfiguration](../../installation/cloud-native/index.md) statt der systemd-Dateien. Die [bebilderte Anleitung](https://rustfs.com/blog/pool-expansion-cold-and-hot-expansion/) zeigt die Schritte in der Console.
