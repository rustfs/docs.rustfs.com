---
title: "On-demand Migration"
description: "Übernehmen Sie fehlende Objekte bei einem Lesevorgang oder per Backfill aus einer externen Quelle in einen RustFS-Bucket – am Beispiel von Cloudflare R2."
---

Diese Seite erklärt die On-demand Migration, die Voraussetzungen und den praktischen Ablauf einer Migration am Beispiel von Cloudflare R2.

Wenn Sie von MinIO migrieren, vergleichen Sie zuerst die [Migrationswege und Voraussetzungen für eine Rückkehr](/de/reference/minio-migration).

## 1. Überblick

Die On-demand Migration ist eine bedarfsgesteuerte Migration (eingehender Abruf). Wenn ein Client einen Schlüssel liest, der im lokalen Bucket fehlt, ruft RustFS das Objekt von der konfigurierten Quelle ab, liefert es aus und speichert es lokal. Sie können zusätzlich einen Backfill (Hintergrundübernahme) starten, um Schlüssel abzurufen, die noch kein Client angefordert hat. Das Aktivierungsformular weist darauf hin, dass RustFS auf der Quelle weder schreibt noch löscht. Die Migrationsseite erläutert, dass neue `PUT`- und `DELETE`-Operationen in RustFS nicht zur Quelle synchronisiert werden und spätere Änderungen an der Quelle lokale Kopien nicht aktualisieren. Die On-demand Migration ist keine fortlaufende Replikation von der Quelle.

| Ziel | Verwenden |
| --- | --- |
| Objekte aus einem Provider der Liste unten bei einem Lese-Miss oder per Backfill in RustFS übernehmen | On-demand Migration |
| Objektversionen aus einem RustFS-Bucket in einen anderen Bucket übertragen | [Bucket-Replikation](./replication.md) |
| Standortkonfiguration und Identitätsdaten zwischen Bereitstellungen synchronisieren | [Site-Replikation](/de/operations/high-availability/site-replication) |

Die [Bucket-Replikation](./replication.md) ist eine ausgehende Kopie von Objektversionen und setzt Versionierung auf beiden Buckets voraus. Nachdem ein Schlüssel lokal gespeichert ist, folgt die On-demand Migration der Quelle nicht weiter.

**Source connection** → **Provider** listet diese Quellen. Die Namen sind die Console-Beschriftungen. Google Cloud Storage erscheint zweimal: HMAC und Native.

1. Amazon S3
2. S3-compatible storage
3. MinIO
4. RustFS
5. Cloudflare R2
6. Google Cloud Storage (HMAC)
7. Azure Blob Storage (Native)
8. Google Cloud Storage (Native)

![Provider-Menü der RustFS-Console für die On-demand Migration mit Amazon S3, S3-compatible storage, MinIO, RustFS, Cloudflare R2, Google Cloud Storage (HMAC), Azure Blob Storage (Native) und Google Cloud Storage (Native)](./images/rustfs-console-on-demand-migration-source-providers.png)

Wenn Sie einen Provider benötigen, der nicht in dieser Liste steht, erstellen Sie einen Pull Request im [RustFS-Repository](https://github.com/rustfs/rustfs) zur offiziellen Prüfung.

:::warning[Keine Replikationsschleife erzeugen]

Wählen Sie keinen Bucket als Quelle der On-demand Migration, der bereits Replikationsziel dieses lokalen Buckets ist.

:::

:::note[Das Aktivieren der Quelle kopiert keine Daten]

**Migration active** bedeutet, dass die Quelle mit dem Bucket verknüpft ist. Die Laufzeitzähler bleiben bei null, bis ein Client einen fehlenden Schlüssel liest oder Sie einen Backfill starten.

:::

## 2. Voraussetzungen

- Eine installierte RustFS-Instanz. Installieren Sie RustFS mit dem [Linux-Schnellstart](/de/installation/linux/quick-start), melden Sie sich an der Console an und erstellen Sie einen Bucket. In diesem Beispiel wurde Console v1.0.3 auf Port `9001` verwendet.
- Die RustFS-CLI [`rc`](/de/operations/rc) auf dem Host, der den lokalen Bucket liest.
- Ein [Cloudflare-R2](https://developers.cloudflare.com/r2/)-Bucket für dieses Beispiel.

## 3. Migration

Dieser Abschnitt verwendet **Cloudflare R2 als Beispiel**. Eine Migration von einem anderen Provider aus der Liste im Überblick folgt demselben Ablauf: einen leeren lokalen Bucket erstellen, die On-demand Migration aktivieren, **Provider** auswählen, **Test connection** auswählen, **Enable migration** auswählen und danach Objekte bei einem GET-Miss oder per Backfill abrufen. Nur Endpunkt, Zugangsdaten und Bucket-Felder unterscheiden sich je nach Provider.

Die Screenshots in diesem Beispiel verwenden Platzhalter für die R2-Konto-ID und den Zugriffsschlüssel. Der Host in der Terminal-Eingabeaufforderung ist `localhost`.

Zugangsdaten und Endpunkt in diesem Abschnitt gelten für das Cloudflare-R2-Beispiel. Für einen anderen Provider tragen Sie Endpunkt, Zugangsdaten mit Leserechten und Bucket-Namen dieses Systems in dieselben Console-Felder ein.

- Eine RustFS-Console mit **On-demand migration**. In diesem Beispiel wurde Console v1.0.3 auf Port `9001` verwendet.
- Ein Console-Konto, das die **Settings** des lokalen Buckets öffnen kann.
- Die RustFS-CLI [`rc`](/de/operations/rc) auf dem Host, der den lokalen Bucket liest.
- Ein Cloudflare-R2-API-Token, das Objekte im Quell-Bucket lesen kann. Begrenzen Sie das Token nach Möglichkeit auf diesen Bucket. Öffentlicher Zugriff auf den R2-Bucket gehört nicht zu diesem Ablauf.
- Der R2-S3-Endpunkt des Quell-Buckets, `https://<account-id>.r2.cloudflarestorage.com`. Wenn der Bucket eine Jurisdiction nutzt, kopieren Sie den Endpunkt aus dem R2-Dashboard.

Richten Sie `rc` auf die lokale RustFS-S3-API aus, nicht auf R2:

```bash
rc alias set rustfs http://localhost:9000 <your-access-key> <your-secret-key> --region us-east-1 --bucket-lookup path
```

Der lokale Bucket heißt in diesem Beispiel `migration`, der R2-Bucket `dl-rustfs`. Für `migration` war die Versionierung aktiviert und Object Lock deaktiviert. Weder Object Lock noch Versionierung waren für die Aktivierung der On-demand Migration erforderlich. Bei aktivierter Versionierung kann ein lokaler Löschmarker den Quellschlüssel verdecken.

:::warning[Quell-Token mit reinen Leserechten verwenden]

Erstellen Sie ein R2-Token, das den Quell-Bucket lesen, dort aber weder schreiben noch löschen kann. Das Formular weist darauf hin, dass RustFS den geheimen Schlüssel speichert und ihn nicht an die Console zurückgibt.

:::

### 1. Einen leeren lokalen Bucket erstellen

Öffnen Sie in der Console **Browser** → **Buckets**, erstellen Sie einen Bucket namens `migration` und stellen Sie sicher, dass er keine Objekte enthält. Öffnen Sie **Settings** dieses Buckets, um die Quelle zu verknüpfen.

![RustFS-Console-Browser mit dem leeren Bucket migration vor der On-demand Migration](./images/rustfs-console-empty-bucket-before-on-demand-migration.png)

### 2. On-demand Migration öffnen

1. Öffnen Sie den Bucket `migration` und wählen Sie **Settings**.
2. Wählen Sie **Automation**.
3. Suchen Sie **On-demand migration**.
4. Wenn noch nichts konfiguriert ist, wählen Sie **Open migration settings** oder **+ Enable on-demand migration**. Wenn die Migration bereits aktiv ist, wählen Sie **Manage migration**.

Solange noch keine Quelle konfiguriert ist, meldet die Seite, dass keine Migrationsquelle eingerichtet ist, und bietet **+ Enable on-demand migration** an.

![Seite für die On-demand Migration in der RustFS-Console, bevor eine Quelle konfiguriert ist, mit Enable on-demand migration](./images/rustfs-console-enable-on-demand-migration.png)

Nachdem die Quelle aktiviert ist, zeigt **Automation** den Status **Migration active** und **Manage migration**.

![Automation-Einstellungen des Buckets migration in der RustFS-Console mit aktiver On-demand Migration](./images/rustfs-console-bucket-automation-on-demand-migration.png)

### 3. Cloudflare R2 als Quelle für den Bucket konfigurieren

Legen Sie die Quelle unter **Enable on-demand migration** wie folgt fest. Ersetzen Sie Konto-ID und Schlüssel durch Ihr eigenes R2-Token. Lassen Sie das Sitzungstoken leer, sofern das Token keines verlangt. Lassen Sie **Local prefix** leer, damit der gesamte Quell-Namespace sichtbar ist. In diesem Beispiel wurde kein zusätzliches Präfix gespeichert (**All keys**, **No added prefix**).

| Feld | Beispielwert |
| --- | --- |
| Source | Cloudflare R2 |
| Endpoint | `https://<account-id>.r2.cloudflarestorage.com` |
| Region | `us-east-1` (das Formular akzeptiert auch `auto`) |
| Source Bucket | `dl-rustfs` |
| Addressing style | Automatic |
| Access Key | R2-Zugriffsschlüssel-ID |
| Secret Key | Geheimer R2-Zugriffsschlüssel |
| Session token | Leer |
| Local prefix | Leer |

![Formular Enable on-demand migration für eine Cloudflare-R2-Quelle, Endpunkt und Zugriffsschlüssel durch Platzhalter ersetzt](./images/rustfs-console-on-demand-migration-r2-source-form.png)

### 4. Die Verbindung testen und die Migration aktivieren

Wählen Sie **Test connection**. Eine erfolgreiche Prüfung meldet **Connection test passed** und zeigt einen Beispiel-Objektschlüssel aus dem Quell-Bucket. Wählen Sie danach **Enable migration**.

![Connection test passed im Dialog Enable on-demand migration, einschließlich eines Beispiel-Objektschlüssels](./images/rustfs-console-on-demand-migration-connection-test-passed.png)

Dasselbe Ergebnis erscheint auch als Benachrichtigung (Toast):

![Toast Connection test passed im Dialog der On-demand Migration](./images/rustfs-console-on-demand-migration-connection-test-toast.png)

Der Konfigurationsstatus wechselt auf **Migration active**. Bis etwas gelesen oder per Backfill abgerufen wird, bleibt **Runtime status** bei null migrierten Objekten und null migrierten Daten. **Latest job** bleibt **No backfill yet**.

![On-demand Migration für den Bucket migration aktiv, Laufzeitzähler noch bei null](./images/rustfs-console-on-demand-migration-active-zero-runtime.png)

### 5. Ein Objekt mit rc cp abrufen

Lesen Sie den lokalen Bucket mit `rc`. Senden Sie diese Anfrage nicht an den R2-Endpunkt. In diesem Beispiel war der lokale Bucket noch leer, sodass ein fehlendes Objekt abgerufen wurde. Der erste Miss liefert das Objekt an den Client aus und speichert es lokal. Spätere Lesevorgänge für denselben Schlüssel bedient RustFS direkt.

```bash
rc cp rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb /tmp/
```

```text
rustfs/migration/artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb -> /tmp/rustfs-nightly-2026-11-02.deb (71.34 MiB)
```

Verwenden Sie einen anderen Schlüssel, wenn der Quell-Bucket dieses Objekt nicht enthält. Die Terminalsitzung zeigt dieses `rc cp` und spätere `rc ls`-Prüfungen des lokalen Nightly-Präfixes. Die Auflistung zeigt das lokale Präfix, nachdem die Objekte übernommen wurden. Das einzelne `rc cp` oben ist der Abruf von 71,34 MiB.

![Terminal mit rc cp, das während der On-demand Migration ein Objekt von 71,34 MiB über den lokalen Bucket migration abruft](./images/rustfs-rc-cp-on-demand-migration-single-object.png)

Dasselbe Nightly-Präfix im R2-Bucket, wie es im Cloudflare-Dashboard erschien:

![Cloudflare-R2-Objektliste des Nightly-Präfixes, das als Quelle der On-demand Migration diente](./images/rustfs-cloudflare-r2-nightly-objects-before-migration.png)

Die Bucket-Größe in diesem Dashboard entspricht dem von Cloudflare gemeldeten Gesamtwert. Die nachfolgenden RustFS-Zähler auf dieser Seite zeigen die vom Migrationsjob gemeldeten Werte.

Nach dem Abruf des einzelnen Objekts zeigt der Console-**Browser** dieses Objekt im lokalen Bucket:

![RustFS-Console-Browser mit rustfs-nightly-2026-11-02.deb nach einem Lesevorgang der On-demand Migration](./images/rustfs-console-browser-single-object-on-demand-migration.png)

### 6. Ein Präfix per Backfill übernehmen

**Start backfill** durchsucht die Quelle und ruft Schlüssel ab, die lokal noch nicht vorhanden sind. Der Dialog verwendete in diesem Beispiel diese Einstellungen:

| Option | Bedeutung | Beispielwert |
| --- | --- | --- |
| Source listing prefix | Nur dieses Präfix auflisten | `artifacts/rustfs/packages/nightly/` |
| Existing local objects | Verhalten, wenn der Schlüssel bereits lokal ist | **Always skip** |
| Dry run | Treffer auflisten, ohne Objekte in die Warteschlange einzureihen oder zu schreiben | Für den Testlauf ein, für den Abruf aus |

**Dry run** listet passende Objekte auf, ohne ein Objekt einzureihen oder zu schreiben. Prüfen Sie das Präfix und schalten Sie **Dry run** aus, bevor Sie den Abruf starten.

![Dialog Start background backfill mit Nightly-Präfix, Always skip und aktiviertem Dry run](./images/rustfs-console-on-demand-migration-backfill-dry-run.png)

Es folgt ein im Test aufgezeichnetes Präfix-Listing. Der erste Schlüssel war in der Testaufzeichnung abgeschnitten. Der vollständige Schlüssel hat die Form `artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-29.deb`. Die Zeitstempel stammen aus der Testaufzeichnung (näherungsweise UTC). Die vollständige Liste ist länger als dieser Auszug.

```text
…ghtly-2026-10-29.deb
[2026-11-02 03:25:08]  70.36 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-30.deb
[2026-11-02 03:25:08]  70.65 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-10-31.deb
[2026-11-02 03:25:08]  71.15 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-01.deb
[2026-11-02 03:14:39]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-2026-11-02.deb
[2026-11-02 03:25:08]  71.34 MiB artifacts/rustfs/packages/nightly/rustfs-nightly-latest.deb
```

Während ein Backfill Objekte schreibt, zeigt die Console die Anzahl der aufgelisteten und abgerufenen Objekte an. Solange der Quell-Scan noch läuft, wird kein Fortschritt in Prozent angezeigt.

![Dialog Backfill in progress mit aufgelisteten Objekten, abgerufenen Objekten und migrierten Daten](./images/rustfs-console-on-demand-migration-backfill-in-progress.png)

### 7. Einen Testlauf ausführen und dann den Quell-Namespace übernehmen

Lassen Sie **Source listing prefix** leer, um den konfigurierten Quell-Namespace zu durchsuchen. Führen Sie zuerst **Dry run** aus und prüfen Sie die aufgelistete Menge. Schalten Sie **Dry run** danach aus und starten Sie den Backfill.

Ein Testlauf in diesem Beispiel endete mit aufgelisteten Objekten und ohne Abruf:

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 0 | 0 | 0 | 0 B |

![Background backfill nach einem Testlauf abgeschlossen, 128 Objekte aufgelistet und keines abgerufen](./images/rustfs-console-on-demand-migration-backfill-listed-only.png)

Der anschließende vollständige Backfill mit leerem Präfix endete so:

| Listed | Pulled | Skipped | Failed objects | Data |
| --- | --- | --- | --- | --- |
| 128 | 127 | 1 | 0 | 8.0 GiB |

![Background backfill für den Quell-Namespace abgeschlossen, 127 Objekte abgerufen und keine fehlgeschlagenen Objekte](./images/rustfs-console-on-demand-migration-backfill-completed.png)

### 8. Den Bucket prüfen

Prüfen Sie auf der Seite der On-demand Migration:

1. **Runtime status** – migrierte Objekte und migrierte Daten sind nicht mehr null, und es sind keine Abruffehler verzeichnet.
2. **Background backfill** – der letzte Job zeigt die Anzahlen für aufgelistet, abgerufen, übersprungen und fehlgeschlagen.
3. **Browser** und `rc` – listen Sie das Präfix mit `rc ls` auf, wie in der Terminalsitzung oben, und lesen Sie einen lokalen Schlüssel erneut mit `rc cp`.

In diesem Beispiel zeigte der Laufzeitbereich für **Migrated data** 8,1 GiB und für **Migrated objects** 128. Der letzte Backfill zeigte Listed 128, Pulled 127, Skipped 1, Failed objects 0 und Data 8,0 GiB.

![Laufzeit der On-demand Migration und abgeschlossener Backfill nach dem Abruf aus Cloudflare R2](./images/rustfs-console-on-demand-migration-runtime-after-backfill.png)

Die Bucket-Liste zeigt nach Abschluss `migration` mit 128 Objekten und 8,1 GiB:

![RustFS-Console-Bucket-Liste mit dem Bucket migration nach der On-demand Migration](./images/rustfs-console-bucket-list-after-on-demand-migration.png)

:::warning[Die lokale Kopie folgt der Quelle nicht]

Spätere Änderungen desselben Schlüssels in R2 überschreiben das lokale Objekt nicht. Ein lokales `PUT` für diesen Schlüssel wird nicht zur Quelle zurückgeschrieben und hat Vorrang vor dem Quellschlüssel. Die On-demand Migration ist keine fortlaufende Replikation von der Quelle.

:::

### Nächste Schritte

- [Bucket-Replikation konfigurieren](./replication.md), wenn Sie eine ausgehende Kopie benötigen
- [rc installieren und verwenden](/de/operations/rc)
- [Site-Replikation konfigurieren](/de/operations/high-availability/site-replication) für Standortkonfiguration und Identitätsdaten
