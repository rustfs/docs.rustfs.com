---
title: "Automatio"
description: "Geben Sie einem Automatio-Agenten Zugriff auf einen einzelnen RustFS-Bucket, damit er dort Objekte hochladen, auflisten, lesen und löschen kann."
---

[Automatio](https://automatio.ai) ist ein gehosteter KI-Agent für Automatisierung, Programmierung und Recherche, mit dem Sie in einem Chat arbeiten. In dieser Anleitung erhält der Agent einen eigenen RustFS-Benutzer, der auf einen Bucket beschränkt ist. So kann er seine Ergebnisse dort speichern und mit den enthaltenen Objekten arbeiten. Sie erstellen die Richtlinie und den Benutzer, speichern die Zugangsdaten in Automatio und führen eine erste Aufgabe aus. Der Ablauf wurde mit RustFS `1.1.0` und `boto3` `1.45.11` überprüft.

Sie benötigen einen laufenden RustFS-Server, Zugriff auf dessen Console, einen Bucket namens `my-bucket` und ein Automatio-Konto. Der Einstieg in Automatio ist kostenlos; die Arbeit des Agenten verbraucht Credits.

## Architektur

```mermaid
flowchart LR
	Chat["Automatio chat"] --> Project["Project<br>boto3"]
	Project -->|"S3 API over HTTPS"| RustFS["RustFS :9000"]
```

Der Agent arbeitet in einem Projekt, einem eigenen kleinen Linux-Rechner in der Cloud von Automatio. Dort führt er einen Standard-S3-Client aus. Automatio hat keinen eingebauten RustFS-Konnektor und ist kein Backup- oder Synchronisierungsdienst.

:::warning[Die S3-API muss aus dem Internet erreichbar sein]

Ein Projekt kann weder `http://localhost:9000` noch ein privates Netzwerk erreichen. Veröffentlichen Sie die S3-API über HTTPS, zum Beispiel [hinter Caddy](/developer/integration/reverse-proxy/caddy), und belassen Sie die Console in einem vertrauenswürdigen Netzwerk. Der Proxy muss den `Host`-Header und den Anfragepfad unverändert weitergeben, da beide Teil der Anfragesignatur sind.

:::

## 1. Eine Richtlinie für einen Bucket erstellen

Öffnen Sie in der RustFS Console **Policies** (Richtlinien) und wählen Sie **New Policy**. Geben Sie unter **Policy Name** `automatio-my-bucket` ein, fügen Sie dieses Dokument unter **Policy** ein und wählen Sie anschließend **Save**:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": ["arn:aws:s3:::my-bucket"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::my-bucket/*"]
    }
  ]
}
```

Lassen Sie `s3:PutObject` und `s3:DeleteObject` weg, wenn der Agent nur lesen soll.

## 2. Einen Benutzer für den Agenten erstellen

Öffnen Sie **Users** (Benutzer) und wählen Sie **Add User**. Geben Sie unter **User Name** `automatio-agent` und unter **Password** einen langen Zufallswert ein, wählen Sie unter **Policy** `automatio-my-bucket` aus und anschließend **Submit**.

Der Benutzername ist der Zugriffsschlüssel, das Passwort der geheime Schlüssel. Geben Sie dem Agenten nicht Ihre Root-Anmeldedaten.

## 3. Die Zugangsdaten in Automatio speichern

1. Öffnen Sie in Automatio **Integrations** und dann die Registerkarte **API Keys**.
2. Wählen Sie **Add API Key**, vergeben Sie den Namen `RUSTFS_AGENT_ACCESS_KEY` und fügen Sie den Benutzernamen ein.
3. Wählen Sie erneut **Add API Key**, vergeben Sie den Namen `RUSTFS_AGENT_SECRET_KEY` und fügen Sie das Passwort ein.

Fügen Sie die Zugangsdaten nicht in den Chat ein, da alles in einem Chat gespeichert wird.

## 4. Eine erste Aufgabe ausführen

Starten Sie einen neuen Chat und senden Sie diese Nachricht mit Ihrem eigenen Endpunkt:

```text
Make a small text file named hello.txt with three lines, upload it to my RustFS bucket
my-bucket (S3 endpoint https://<your-s3-hostname>, region us-east-1, path-style addressing),
list the bucket, then read the file back and show me its text. My keys are saved as
RUSTFS_AGENT_ACCESS_KEY and RUSTFS_AGENT_SECRET_KEY.
```

Der Agent erstellt ein Projekt und fragt nach den beiden Schlüsseln:

1. Öffnen Sie im Projektbereich **Project** und dann **Environment variables**.
2. Wählen Sie `RUSTFS_AGENT_ACCESS_KEY` und `RUSTFS_AGENT_SECRET_KEY` aus und klicken Sie auf **Save**.
3. Wählen Sie **Restart now**.
4. Schreiben Sie `go on` in den Chat.

Der Agent lädt die Datei hoch, listet den Bucket auf und zeigt den zurückgelesenen Text. Bleiben Sie für die nächste Aufgabe mit diesem Bucket im selben Chat.

:::warning[Wer die Zugangsdaten lesen kann]

Alle Personen, die Sie in das Projekt einladen, können die darin enthaltenen Zugangsdaten lesen. Wenn Sie den Agenten bitten, ein Objekt zu löschen, tut er dies ohne gesonderte Bestätigung.

:::

## 5. Das Objekt überprüfen

Listen Sie den Bucket mit Ihrem eigenen S3-Client auf:

```bash
aws s3 ls s3://my-bucket/ --endpoint-url https://<your-s3-hostname>
```

Um das Objekt zu entfernen, schreiben Sie `Delete hello.txt from the bucket and list it again.` in den Chat.

## Fehlerbehebung

### Der Agent meldet, dass die Schlüssel fehlen

Ein Projekt liest seine Umgebungsvariablen beim Start. Prüfen Sie, ob unter **Environment variables** beide Schlüssel ausgewählt sind, wählen Sie **Restart now** und schreiben Sie dann `go on`.

### Anfragen schlagen mit `AccessDenied` fehl

Die Richtlinie gilt nur für `my-bucket`. Das Erstellen oder Löschen von Buckets sowie jede Anfrage an einen anderen Bucket wird abgelehnt. Prüfen Sie den Bucket-Namen in der Richtlinie und in Ihrer Nachricht.

## Nächste Schritte

- Lesen Sie [Benutzer, Gruppen und Richtlinien](/security-compliance/iam/policies), um den Agenten auf ein Präfix zu beschränken oder das Löschen zu verbieten.
- Um den Zugriff zu widerrufen, löschen Sie den Benutzer in der Console unter **Users** und die beiden gespeicherten Schlüssel in Automatio. Die Objekte bleiben im Bucket.
- Die [Automatio-Dokumentation](https://automatio.ai/docs) beschreibt, was der Agent darüber hinaus kann.
