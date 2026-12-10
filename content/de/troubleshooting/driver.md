---
title: "Laufwerksausfälle"
description: "Ersetzen Sie ein ausgefallenes Laufwerk und lassen Sie RustFS die fehlenden Daten automatisch wiederherstellen."
---

RustFS verwendet Erasure Coding, damit Daten lesbar und schreibbar bleiben, wenn einzelne Laufwerke ausfallen. Nachdem Sie ein ausgefallenes Laufwerk ersetzt haben, stellt RustFS die fehlenden Daten automatisch darauf wieder her (Healing). Informationen zum Status der Datenwiederherstellung und zu manuellen Heal-Aufgaben finden Sie unter [Datenwiederherstellung von Knoten](/de/operations/high-availability/node-healing).

Ersetzen Sie `/data/rustfs0` und `/dev/sdb` durch den Einhängepunkt und das Gerät des ausgefallenen Laufwerks. Prüfen Sie den Gerätenamen, bevor Sie das Laufwerk formatieren. `mkfs.xfs` löscht alle Daten auf dem ausgewählten Gerät.

## 1. RustFS stoppen und das ausgefallene Laufwerk aushängen

Hängen Sie das ausgefallene Dateisystem aus. Wenn es mehrere Einhängepunkte hat, hängen Sie jeden davon aus.

```bash
sudo umount /data/rustfs0
```

:::note[Gerät ist belegt]

Wenn `umount` meldet, dass das Gerät belegt ist („device is busy“), stoppen Sie RustFS sowie alle anderen Prozesse, die den Einhängepunkt noch geöffnet halten, und führen Sie `umount` erneut aus.

```bash
sudo systemctl stop rustfs
```

:::

## 2. Laufwerk ersetzen und vorbereiten

Bauen Sie ein Ersatzlaufwerk ein, das mindestens so groß ist wie das ausgefallene Laufwerk. Verwenden Sie XFS – dasselbe Dateisystem wie auf den anderen RustFS-Laufwerken. Unter [Laufwerke vorbereiten](/de/installation/requirement/disk-preparation) erfahren Sie, wie Sie das Gerät identifizieren und eine eindeutige Bezeichnung wählen.

```bash
sudo mkfs.xfs -f -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

## 3. Ersatzlaufwerk am ursprünglichen Pfad einhängen

Der Einhängepunkt muss mit dem in `RUSTFS_VOLUMES` (in `/etc/default/rustfs`) konfigurierten Pfad identisch bleiben. Hängen Sie das Laufwerk über die Dateisystem-UUID ein, damit nach einem Neustart nicht versehentlich das falsche Laufwerk eingebunden wird, falls sich Gerätenamen ändern.

```ini title="/etc/fstab"
UUID=<filesystem-uuid> /data/rustfs0 xfs defaults,noatime,nodiratime 0 0
```

Lesen Sie die UUID nach dem Formatieren aus:

```bash
sudo blkid -s UUID -o value /dev/sdb
```

Prüfen Sie `/etc/fstab`, hängen Sie anschließend alle Einträge ein und bestätigen Sie den Pfad:

```bash
sudo mount -a
findmnt /data/rustfs0
```

Starten Sie RustFS, nachdem das Ersatzlaufwerk eingehängt ist:

```bash
sudo systemctl start rustfs
```

Bestätigen Sie, dass das Dateisystem über freien Speicherplatz verfügt:

```bash
df -hT /data/rustfs0
```

:::note[Fehler beim Einhängen]

Wenn das Einhängen fehlschlägt, prüfen Sie, ob die UUID in `/etc/fstab` mit dem neuen Dateisystem übereinstimmt.

:::

## 4. Datenwiederherstellung beobachten

```bash
journalctl -u rustfs -f
tail -f /var/log/rustfs/rustfs.log
```

Sobald RustFS an einem bekannten Einhängepunkt ein frisch formatiertes Laufwerk erkennt, reiht es die Datenwiederherstellung für die fehlenden Daten automatisch ein. Sie können den Laufwerksstatus auch in der Console prüfen oder die Heal-Warteschlange mit `rc` verfolgen, wie unter [Datenwiederherstellung von Knoten](/de/operations/high-availability/node-healing) beschrieben.

Die Datenwiederherstellung liest intakte Shards und schreibt rekonstruierte Daten, weshalb die Laufwerks- und Netzwerkauslastung währenddessen ansteigen kann. Nach Abschluss des Zyklus melden die Protokolle den Erfolg oder listen Objekte auf, deren Wiederherstellung fehlgeschlagen ist.

## 5. Anschlussprüfungen

- Wenn mehrere Laufwerke derselben Fertigungscharge ausfallen, prüfen Sie die übrigen Laufwerke dieser Charge häufiger.
- Proben Sie dieses Verfahren regelmäßig, damit das Team es bei einem Vorfall sicher ausführen kann.
- Wenn mehrere Laufwerke gleichzeitig ausfallen, planen Sie ein Wartungsfenster ein, damit Austausch und Datenwiederherstellung nicht mit Spitzenlasten konkurrieren.

## Nächste Schritte

- [Ausgefallenen Knoten wiederherstellen](/de/troubleshooting/node)
- [Datenwiederherstellung überwachen](/de/operations/high-availability/node-healing)
