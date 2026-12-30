---
title: "Benutzer, Gruppen und Richtlinien"
description: "Diese Seite beschreibt die Verwaltung von IAM-Benutzern und -Gruppen in RustFS, das JSON-Format von Richtliniendokumenten, Bedingungsoperatoren und integrierte Richtlinien."
---

Diese Seite behandelt die tägliche IAM-Verwaltung: Benutzer und Gruppen anlegen, Richtlinien zuweisen und eigene Richtliniendokumente schreiben.

## Voraussetzungen

Melden Sie sich mit einem Konto an, das die betreffenden Benutzer, Gruppen oder Richtlinien verwalten darf. Vergeben Sie nur die jeweils benötigten Rechte.

Richten Sie auf dem RustFS-Host mit [`rc`](/operations/rc) einen lokalen Alias ein. Geben Sie die Zugangsdaten auf Aufforderung ein. Verwenden Sie für den Fernzugriff die HTTPS-Adressen Ihrer Installation und beschränken Sie den Verwaltungsport auf ein vertrauenswürdiges Netzwerk.

```bash
rc alias set local http://localhost:9000 --admin-endpoint http://localhost:9001
```

## Benutzer verwalten

Öffnen Sie **Benutzer** in der Console, um einen Benutzer anzulegen oder seinen Status zu ändern. Prüfen Sie anschließend die Liste und die Kontodetails. Ersetzen Sie `alice` durch den Benutzernamen.

```bash
rc admin user ls local
rc admin user info local alice
```

:::note

Ein Benutzername (Zugriffsschlüssel) darf keine Leerzeichen enthalten und darf nicht mit dem Root-Zugriffsschlüssel übereinstimmen. Beim Anlegen eines Benutzers ist der geheime Zugriffsschlüssel erforderlich.

:::

## Gruppen verwalten

Erstellen Sie unter **Gruppen** eine Gruppe und wählen Sie die Mitglieder aus. Gruppenrichtlinien gelten für alle Mitglieder. Root und temporäre STS-Identitäten können keiner Gruppe beitreten. Entfernen Sie vor dem Löschen einer Gruppe alle Mitglieder.

```bash
rc admin group ls local
rc admin group info local developers
```

## Richtlinien zuweisen

Prüfen Sie die Richtlinie vor der Zuweisung. Das Beispiel weist `alice` zusätzlich `readonly` zu und zeigt danach die Zuordnungen. Für eine Gruppe ersetzen Sie `--user alice` durch `--group developers`.

```bash
rc admin policy info local readonly
rc admin policy attach local readonly --user alice
rc admin policy entities local
```

## Richtliniendokumente verwalten

Unter **Richtlinien** können Sie Richtlinien prüfen oder aus einem JSON-Dokument erstellen. Prüfen Sie vor dem Speichern die Aktionen und Ressourcen der Beispiele. Mit `rc` können Sie die Richtlinien auflisten und die Hilfe zum Laden einer Datei aufrufen.

```bash
rc admin policy ls local
rc admin policy create --help
```

## Format des Richtliniendokuments [#policy-document-format]

Ein Richtliniendokument ist ein JSON-Objekt mit den Feldern `Version` und `Statement`. Der einzige akzeptierte Wert für `Version` ist `2012-10-17`.

Jedes Statement unterstützt:

| Feld | Erforderlich | Beschreibung |
| --- | --- | --- |
| `Sid` | Nein | Kennung des Statements. |
| `Effect` | Ja | `Allow` oder `Deny`. |
| `Action` | Ja (oder `NotAction`) | Aktionsnamen, Platzhalter sind erlaubt (zum Beispiel `s3:Get*`). |
| `NotAction` | Nein | Trifft auf jede Aktion zu, außer auf die aufgeführten. |
| `Resource` | Ja für S3-Aktionen (oder `NotResource`) | ARNs der Form `arn:aws:s3:::bucket` oder `arn:aws:s3:::bucket/prefix/*`. |
| `NotResource` | Nein | Trifft auf jede Ressource zu, außer auf die aufgeführten. |
| `Condition` | Nein | Bedingungsoperatoren, deren Schlüssel Kontextwerte sind. |

Aktionsnamen sind nach Namensraum gegliedert: `s3:*` für Objekt- und Bucket-Operationen (zum Beispiel `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`, `s3:GetBucketLocation`, `s3:ListAllMyBuckets`), `admin:*` für Verwaltungsoperationen, `sts:AssumeRole` für STS und `kms:*` für die Schlüsselverwaltung.

Unterstützte Bedingungsoperatoren sind unter anderem: `StringEquals`, `StringNotEquals`, `StringEqualsIgnoreCase`, `StringNotEqualsIgnoreCase`, `StringLike`, `StringNotLike`, `ArnEquals`, `ArnNotEquals`, `ArnLike`, `ArnNotLike`, `BinaryEquals`, `IpAddress`, `NotIpAddress`, `Null`, `Bool`, `NumericEquals`, `NumericNotEquals`, `NumericLessThan`, `NumericLessThanEquals`, `NumericGreaterThan`, `NumericGreaterThanEquals`, `DateEquals`, `DateNotEquals`, `DateLessThan`, `DateLessThanEquals`, `DateGreaterThan` und `DateGreaterThanEquals`. An jeden Operator kann `IfExists` angehängt werden (die Bedingung ist erfüllt, wenn der referenzierte Kontextschlüssel fehlt).

### Beispiel: Lesezugriff auf einen Bucket

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::reports"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::reports/*"]
    }
  ]
}
```

### Beispiel: Lese- und Schreibzugriff auf ein Präfix beschränkt

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": ["arn:aws:s3:::app-data"],
      "Condition": {
        "StringLike": {
          "s3:prefix": ["tenant-42/*"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": ["arn:aws:s3:::app-data/tenant-42/*"]
    }
  ]
}
```

### Beispiel: Voller Zugriff, Löschen verweigert

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:*"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    },
    {
      "Effect": "Deny",
      "Action": ["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:DeleteBucket"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    }
  ]
}
```

:::note

Ein explizites `Deny` hat immer Vorrang vor `Allow`. Das zweite Statement gilt daher für Löschoperationen, auch wenn `s3:*` sie ebenfalls trifft. Weitere Informationen finden Sie unter [Auswertungssemantik](./index.md#policy-evaluation-semantics).

:::

## Integrierte Richtlinien

RustFS definiert fünf integrierte Richtlinien, die Sie zuweisen können, ohne sie zuvor anzulegen:

| Richtlinie | Gewährt |
| --- | --- |
| `readwrite` | Alle S3-Aktionen (`s3:*`) auf allen Ressourcen sowie `sts:AssumeRole`. |
| `readonly` | `s3:GetBucketLocation`, `s3:GetObject` und `s3:GetBucketQuota` auf allen Ressourcen sowie `sts:AssumeRole`. |
| `writeonly` | `s3:PutObject` auf allen Ressourcen sowie `sts:AssumeRole`. |
| `diagnostics` | Administrative Diagnoseaktionen (`admin:Profiling`, `admin:ServerTrace`, `admin:ConsoleLog`, `admin:ServerInfo`, `admin:TopLocksInfo`, `admin:OBDInfo`, `admin:Prometheus`, `admin:BandwidthMonitor`) sowie `sts:AssumeRole`. |
| `consoleAdmin` | Alle Admin-Aktionen (`admin:*`), alle KMS-Aktionen (`kms:*`), alle S3-Aktionen (`s3:*`) sowie `sts:AssumeRole`. |

:::warning

Die integrierte Richtlinie `readonly` enthält weder `s3:ListBucket` noch `s3:ListAllMyBuckets`. Mit der Berechtigung `s3:GetBucketLocation` können Sie Bucket-Namen in RustFS sehen; mit `s3:GetObject` können Sie Objekte über einen bekannten Objektschlüssel abrufen. Um Objekte in einem Bucket aufzulisten, fügen Sie eine benutzerdefinierte Richtlinie hinzu, die `s3:ListBucket` für diesen Bucket gewährt.

:::
