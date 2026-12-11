---
title: "Anmeldedatenverwaltung"
description: "Konfigurieren und rotieren Sie die Root-Anmeldedaten von RustFS, legen Sie das RPC-Geheimnis zwischen den Knoten fest und nutzen Sie MinIO-kompatible Umgebungsaliase."
---

## Root-Anmeldedaten

RustFS liest die Root-Anmeldedaten (Administrator-Zugangsdaten) aus den folgenden Umgebungsvariablen:

```bash
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Sind beide Variablen nicht gesetzt, verwendet der Server die integrierten Standardwerte `rustfsadmin` / `rustfsadmin`.

:::warning[Sichere Root-Anmeldedaten wählen]

[AWS Signature Version 4 (SigV4)](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-signing-elements.html) bettet den Zugriffsschlüssel in einen durch Schrägstriche getrennten Gültigkeitsbereich (Credential Scope) ein:

`<access-key>/<date>/<region>/<service>/aws4_request`

Verwenden Sie kein `/` in `RUSTFS_ACCESS_KEY`, da Zugriffsschlüssel und Gültigkeitsbereich sonst fehlerhaft geparst werden. Wir empfehlen, ausschließlich ASCII-Großbuchstaben und Ziffern (`A-Z`, `0-9`) zu verwenden – entsprechend dem Format, das RustFS selbst erzeugt. Verwenden Sie keine unveränderte Base64-Ausgabe als Zugriffsschlüssel. Verwenden Sie für `RUSTFS_SECRET_KEY` einen eigenen starken Zufallswert.

Die Standard-Anmeldedaten `rustfsadmin` sind öffentlich und allgemein bekannt. Der Container-Entrypoint gibt eine Warnung aus, startet aber trotzdem. Setzen Sie immer von den Standardwerten abweichende Anmeldedaten, bevor Sie die Ports 9000 und 9001 über localhost hinaus freigeben. Zusätzlich **muss** ein Cluster mit mehreren Knoten, der ausschließlich mit den Standard-Anmeldedaten läuft, `RUSTFS_RPC_SECRET` setzen (siehe unten). Der Server verweigert die Ableitung der Knoten-zu-Knoten-RPC-Authentifizierung aus dem standardmäßigen geheimen Zugriffsschlüssel.

:::

## Übergabe über Dateien (Docker- und Kubernetes-Secrets)

Anstatt Zugangsdaten direkt als Umgebungsvariablen zu hinterlegen, können Sie RustFS auf Dateien verweisen, die diese Werte enthalten:

```bash
RUSTFS_ACCESS_KEY_FILE=/run/secrets/rustfs_access_key
RUSTFS_SECRET_KEY_FILE=/run/secrets/rustfs_secret_key
```

Es gibt gleichwertige CLI-Optionen (`--access-key-file`, `--secret-key-file`). Der Container-Entrypoint erzwingt folgende Regeln:

- Gelesen wird nur die **erste Zeile** der Datei. Führende und abschließende Leerzeichen sowie CR-Zeichen (bei Dateien mit CRLF-Zeilenumbrüchen) werden entfernt. Eine Datei ohne abschließenden Zeilenumbruch ist gültig.
- Werden für denselben Wert sowohl die direkte Variable als auch die `_FILE`-Variante gesetzt, bricht RustFS mit einem Fehler ab: `Set either RUSTFS_ACCESS_KEY or RUSTFS_ACCESS_KEY_FILE, not both.`
- Ein leerer Wert sowie eine leere oder nicht lesbare Datei führen ebenfalls zum sofortigen Abbruch (Exit-Code 1).
- Eine Datei mit dem Standardwert `rustfsadmin` löst dieselbe Warnung aus wie die direkte Variable.

```yaml title="docker-compose example with secrets"
services:
  rustfs:
    image: rustfs/rustfs:latest
    environment:
      - RUSTFS_ACCESS_KEY_FILE=/run/secrets/rustfs_access_key
      - RUSTFS_SECRET_KEY_FILE=/run/secrets/rustfs_secret_key
    secrets:
      - rustfs_access_key
      - rustfs_secret_key
secrets:
  rustfs_access_key:
    file: ./secrets/access_key.txt
  rustfs_secret_key:
    file: ./secrets/secret_key.txt
```

## Root-Anmeldedaten rotieren

Alle Knoten eines Clusters müssen mit **denselben** Root-Anmeldedaten laufen. Die RPC-Authentifizierung zwischen den Knoten wird daraus abgeleitet, sofern `RUSTFS_RPC_SECRET` nicht explizit gesetzt ist.

:::note

Das folgende schrittweise Verfahren folgt bewährter Betriebspraxis und kombiniert verifizierte Mechanismen (Konfiguration per Umgebungsvariable oder Datei sowie Bereitschaftsprüfungen beim rollierenden Neustart). RustFS dokumentiert derzeit keine API für die Online-Rotation der Root-Anmeldedaten.

:::

1. Setzen Sie, falls noch nicht geschehen, **vor** der Rotation explizit `RUSTFS_RPC_SECRET` (denselben Wert auf allen Knoten). Dadurch wird die Authentifizierung zwischen den Knoten von den Root-Anmeldedaten entkoppelt, sodass der Cluster während des rollierenden Neustarts vorübergehend Knoten mit alten und neuen Root-Anmeldedaten gleichzeitig toleriert.
2. Aktualisieren Sie die Umgebungsdatei oder das Secret auf **jedem** Knoten mit dem neuen `RUSTFS_ACCESS_KEY` und `RUSTFS_SECRET_KEY` (oder den Dateien hinter den Varianten `_FILE`).
3. Starten Sie die Knoten **einzeln** neu und warten Sie, bis jeder auf Port 9000 von `GET /health/ready` den Status `200` liefert, bevor Sie den nächsten neu starten.
4. Aktualisieren Sie jeden Client, jede SDK-Konfiguration und jede Automatisierung, die die alten Anmeldedaten verwendet hat.
5. Überprüfung: Signieren Sie eine Anfrage mit den alten Anmeldedaten und bestätigen Sie, dass sie abgelehnt wird.

## RUSTFS_RPC_SECRET (RPC-Authentifizierung zwischen den Knoten)

Die Knoten eines verteilten Clusters authentifizieren ihren internen RPC-Verkehr mit einem gemeinsamen Geheimnis (Shared Secret):

- Wenn `RUSTFS_RPC_SECRET` gesetzt ist, wird dieser Wert direkt verwendet. Setzen Sie **auf jedem Knoten denselben Wert**.
- Wenn es nicht gesetzt ist, wird das Geheimnis per HMAC aus den aktiven Root-Anmeldedaten (Zugriffsschlüssel und geheimer Zugriffsschlüssel) **abgeleitet**. Deshalb müssen alle Knoten dieselben Root-Anmeldedaten verwenden.
- Die Ableitung **verweigert die Authentifizierung**, wenn der geheime Zugriffsschlüssel der Standardwert `rustfsadmin` ist: Ein öffentlich bekanntes Geheimnis würde ein öffentlich berechenbares RPC-Geheimnis ergeben, mit dem jeder Netzwerkteilnehmer Signaturen zwischen den Knoten fälschen könnte. In dieser Konfiguration schlägt die RPC-Authentifizierung zwischen den Knoten fehl, bis Sie entweder `RUSTFS_RPC_SECRET` setzen oder einen vom Standard abweichenden `RUSTFS_SECRET_KEY` konfigurieren.

Wann Sie es explizit setzen sollten:

- Cluster mit mehreren Knoten, die (vorübergehend oder dauerhaft) mit standardmäßigen Root-Anmeldedaten laufen;
- vor der Rotation der Root-Anmeldedaten, damit die Authentifizierung zwischen den Knoten während des Rollouts stabil bleibt;
- Umgebungen, in denen die Authentifizierung zwischen den Knoten unabhängig vom Lebenszyklus der S3-Root-Anmeldedaten sein soll.

```bash
# Same value on every node
RUSTFS_RPC_SECRET=<your-rpc-secret>
```

## Kompatibilitätsaliase

Für die Migration bestehender Umgebungen akzeptiert RustFS Variablen für Zugangsdaten unter älteren und MinIO-kompatiblen Namen, wenn die kanonischen Namen `RUSTFS_ACCESS_KEY` und `RUSTFS_SECRET_KEY` nicht gesetzt sind:

| Akzeptierter Alias | Kanonische Variable |
| --- | --- |
| `RUSTFS_ROOT_USER` (älter) | `RUSTFS_ACCESS_KEY` |
| `RUSTFS_ROOT_PASSWORD` (älter) | `RUSTFS_SECRET_KEY` |
| `MINIO_ROOT_USER` | `RUSTFS_ROOT_USER` → `RUSTFS_ACCESS_KEY` |
| `MINIO_ROOT_PASSWORD` | `RUSTFS_ROOT_PASSWORD` → `RUSTFS_SECRET_KEY` |

Die Präfix-Zuordnung für `MINIO_` deckt eine breitere Allowlist von Variablen ab (Adresse, Console-Adresse, Einstellungen für Audit-Webhooks und weitere) und wird beim Start als Kompatibilitätszuordnung für externe Präfixe angewendet.

:::note

Aliase sind veraltet. Wird einer verwendet, protokolliert der Server einmalig eine Warnung der Form `Environment variable MINIO_ROOT_USER is deprecated, use RUSTFS_ROOT_USER instead`. Verwenden Sie in neuen Bereitstellungen die kanonischen Namen mit dem Präfix `RUSTFS_`. Sind beide gesetzt, hat der kanonische Name stets Vorrang.

:::

## Über die Root-Anmeldedaten hinaus

Der tägliche Zugriff sollte nicht die Root-Anmeldedaten verwenden. Legen Sie eingeschränkte Benutzer, Gruppen, Richtlinien und Dienstkonten über die Console auf Port 9001 oder die IAM-Admin-APIs an und behalten Sie die Root-Anmeldedaten administrativen Vorgängen vor. Weitere Informationen finden Sie in der IAM-Dokumentation im Abschnitt Verwaltung.
