---
title: "Bucket-Kontingent"
description: "Konfigurieren, lesen und prüfen Sie harte Speicherkontingente für einzelne RustFS-Buckets."
---

Bucket-Kontingente von RustFS begrenzen die gesamten Objektdaten, die in einem einzelnen Bucket gespeichert sind. Verwenden Sie ein Kontingent, damit ein Workload nicht mehr als die zugewiesene Kapazität verbraucht, während andere Buckets den übrigen Speicher nutzen können.

## Überblick

RustFS unterstützt derzeit harte, bytebasierte Kontingente. Bevor RustFS einen Schreibvorgang annimmt, vergleicht es die aktuelle Nutzung des Buckets zuzüglich der angeforderten Objektgröße mit dem konfigurierten Limit. Ein Schreibvorgang, der das Limit überschreiten würde, wird mit `InvalidRequest` und der Meldung `Bucket quota exceeded` abgelehnt.

Kontingentprüfungen umfassen diese Operationen:

| Operation | Kontingentverhalten |
| --- | --- |
| Objekt hochladen | Lehnt den Upload ab, wenn die aktuelle Nutzung zuzüglich der Objektgröße das Limit überschreitet. |
| Mehrteiligen Upload abschließen | Prüft die Größe des abgeschlossenen Objekts, bevor der Upload festgeschrieben wird. |
| Objekt in den Bucket kopieren | Prüft die Größe des Quellobjekts gegen das Kontingent des Ziel-Buckets. |
| Objekt löschen | Immer zulässig, damit Sie Kapazität zurückgewinnen können. |

Das Kontingent gilt für Objektdaten, nicht für die Anzahl der Objekte oder die Anfragerate. Ein Bucket ohne konfiguriertes Limit ist unbegrenzt.

:::note[Ersetzende Uploads]

Die Kontingentprüfung reserviert die vollständige Größe des eingehenden Objekts gegen die aktuelle Nutzung des Buckets. Das Ersetzen eines vorhandenen Objektschlüssels kann deshalb genügend freie Kontingentkapazität für das vollständige Ersatzobjekt erfordern.

:::

## In der Console konfigurieren

1. Melden Sie sich an der RustFS Console an und öffnen Sie **S3-Buckets**.
2. Suchen Sie den Bucket und wählen Sie **Settings** (Einstellungen).
3. Suchen Sie unter **Capacity & Metadata** (Kapazität und Metadaten) den Eintrag **Bucket Quota** (Bucket-Kontingent) und wählen Sie **Edit** (Bearbeiten).
4. Aktivieren Sie **Bucket Quota**.
5. Geben Sie die Kontingentgröße ein und wählen Sie **MiB**, **GiB**, **TiB** oder **PiB**.
6. Wählen Sie **Save Quota** (Kontingent speichern).

![Dialog zum Festlegen des Bucket-Kontingents mit Größe und Einheit](./images/bucket-quota-console.png)

Um das Limit zu entfernen, öffnen Sie den Dialog erneut, deaktivieren Sie **Bucket Quota** und speichern Sie die Änderung.

## rc verwenden

Richten Sie auf dem RustFS-Host mit [`rc`](/operations/rc) einen lokalen Alias ein. Geben Sie die Zugangsdaten auf Aufforderung ein. Verwenden Sie für den Fernzugriff die HTTPS-Adressen Ihrer Installation und beschränken Sie den Verwaltungsport auf ein vertrauenswürdiges Netzwerk.

```bash
rc alias set rustfs http://localhost:9000 --admin-endpoint http://localhost:9001
```

### Berechtigungen

Kontingentoperationen erfordern diese Richtlinienaktionen:

| Operation | Erforderliche Aktion |
| --- | --- |
| Kontingent setzen oder löschen | `admin:SetBucketQuota` |
| Kontingent anzeigen | `s3:GetBucketQuota` |

Die Root-Anmeldedaten besitzen diese Berechtigungen. Hängen Sie für die delegierte Administration nur die Aktionen an, die der Ablauf benötigt.

### Kontingent setzen

Setzen Sie ein hartes Kontingent von 1 GiB. `rc` akzeptiert Bytewerte oder Einheiten wie `1G`, `500M` und `10KB`:

```bash
rc bucket quota set rustfs/my-bucket 1G
```

Prüfen Sie Grenzwert und Kontingenttyp. Bei einem neuen Bucket bedeutet `Usage: unknown`, dass noch kein Messwert vorliegt. Die Nutzung kann größer als null sein.

```text
Bucket: my-bucket
Quota: 1 GiB
Usage: unknown
Type:  HARD
```

### Kontingent lesen

```bash
rc bucket quota info rustfs/my-bucket
```

Verwenden Sie `--json`, wenn ein anderes Werkzeug das Ergebnis verarbeiten muss:

```bash
rc bucket quota info rustfs/my-bucket --json
```

Wenn kein Limit konfiguriert ist, meldet die lesbare Ausgabe `Quota: unlimited`.

:::note[Weitergabe der Konfiguration]

Eine Abfrage unmittelbar nach dem Setzen oder Löschen eines Kontingents kann kurz den vorherigen Zustand zurückgeben. Fragen Sie das Kontingent erneut ab und bestätigen Sie den erwarteten Wert, bevor Sie die Überprüfung starten.

:::

### Kontingent löschen

Entfernen Sie das Limit, ohne Objekte zu löschen:

```bash
rc bucket quota clear rustfs/my-bucket
rc bucket quota info rustfs/my-bucket
```

Der Bucket wird unbegrenzt, nachdem die Konfigurationsänderung angewendet wurde.

## Überprüfung

Setzen Sie ein kleines Testkontingent, laden Sie ein Objekt hoch, das hineinpasst, und versuchen Sie anschließend, ein Objekt hochzuladen, das die verbleibende Kapazität überschreitet:

```bash
rc bucket quota set rustfs/my-bucket 1M

dd if=/dev/zero of=/tmp/quota-small.bin bs=1024 count=256
dd if=/dev/zero of=/tmp/quota-large.bin bs=1048576 count=2

rc object copy /tmp/quota-small.bin rustfs/my-bucket/hello.bin
rc object copy /tmp/quota-large.bin rustfs/my-bucket/too-large.bin
```

Der Upload des 256-KiB-Objekts gelingt. Das 2-MiB-Objekt überschreitet das Bucket-Kontingent von 1 MiB; deshalb bricht `rc` mit einem Fehler ab, und RustFS legt `too-large.bin` nicht an.

Löschen Sie das erste Objekt und entfernen Sie das Testkontingent:

```bash
rc object remove rustfs/my-bucket/hello.bin --force
rc bucket quota clear rustfs/my-bucket
rc bucket quota info rustfs/my-bucket
```

Stellen Sie sicher, dass die letzte Abfrage `Quota: unlimited` meldet.

Wenn die Kontingentdurchsetzung ihre interne Konfiguration nicht lesen oder auswerten kann, protokolliert RustFS `Bucket quota check degraded to allow` und lässt den Schreibvorgang zu. Überwachen Sie diese Warnung, weil sie bedeutet, dass die Kontingentdurchsetzung vorübergehend nicht verfügbar ist.

## Nächste Schritte

- [Bucket erstellen](./creation.md)
- [Lebenszyklusregeln verwalten](../lifecycle-management.md)
- [Observability konfigurieren](/de/operations/observability)
