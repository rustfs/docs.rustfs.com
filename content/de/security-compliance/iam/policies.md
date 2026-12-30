---
title: "Benutzer, Gruppen und Richtlinien"
description: "Diese Seite beschreibt die Verwaltung von IAM-Benutzern und -Gruppen in RustFS, das JSON-Format von Richtliniendokumenten, Bedingungsoperatoren und integrierte Richtlinien."
---

Diese Seite behandelt die tägliche IAM-Verwaltung: Benutzer und Gruppen anlegen, Richtlinien zuweisen und eigene Richtliniendokumente schreiben.

## Voraussetzungen

- Installieren Sie [`rc`](/de/operations/rc), bevor Sie administrative RustFS-Befehle verwenden.
- Konfigurieren Sie einen Alias mit Zugangsdaten, deren Richtlinien die entsprechenden Aktionen `admin:*` erlauben.

## Benutzer verwalten

Benutzer lassen sich in der Console (Abschnitt **Identity** in der linken Navigation), mit `rc admin` oder über die Admin-REST-API verwalten. Die nativen Admin-Endpunkte liegen unter dem Präfix `/rustfs/admin/v5`. Anfragen müssen mit AWS Signature V4 von Zugangsdaten signiert sein, deren Richtlinien die entsprechende Aktion `admin:*` erlauben.

| Operation | Methode und Pfad | Hinweise |
| --- | --- | --- |
| Benutzer anlegen oder aktualisieren | `POST /rustfs/admin/v5/users?userId={user}` / `POST /rustfs/admin/v5/users/{user}:resetSecret` | `{"secretKey":"<secret>"}` / `{"newSecretKey":"<secret>","etag":"<etag>"}` |
| Benutzer auflisten | `GET /rustfs/admin/v5/users` | Erfordert `admin:ListUsers`. |
| Benutzerdetails | `GET /rustfs/admin/v5/users/{user}` | Erfordert `admin:GetUser`. |
| Benutzer aktivieren oder deaktivieren | `POST /rustfs/admin/v5/users/{user}:enable` / `POST /rustfs/admin/v5/users/{user}:disable` | `{"etag":"<etag>"}` · Sie können den Status der Zugangsdaten, mit denen der Aufruf erfolgt, nicht ändern. |
| Benutzer löschen | `DELETE /rustfs/admin/v5/users/{user}?etag={etag}` | Erfordert `admin:DeleteUser`. |
| IAM-Daten exportieren | `POST /rustfs/admin/v5/iamExports` | `include` → `Operation` |
| IAM-Daten importieren | `POST /rustfs/admin/v5/iamImports` | `upload`, `validateOnly`, `planId` → `Operation` |

:::note

Ein Benutzername (Zugriffsschlüssel) darf keine Leerzeichen enthalten und darf nicht mit dem Root-Zugriffsschlüssel übereinstimmen. Beim Anlegen eines Benutzers ist der geheime Zugriffsschlüssel erforderlich.

:::

## Gruppen verwalten

Gruppen fassen Benutzer zusammen, damit eine einzige Richtlinienzuordnung für alle Mitglieder gilt. Mitgliedschaft und Status verwalten Sie über diese Endpunkte (entsprechende Funktionen gibt es in der Console unter **Identity**):

| Operation | Methode und Pfad | Hinweise |
| --- | --- | --- |
| Gruppen auflisten | `GET /rustfs/admin/v5/groups` | Erfordert `admin:ListGroups`. |
| Gruppendetails | `GET /rustfs/admin/v5/groups/{group}` | Erfordert `admin:GetGroup`. |
| Mitglieder hinzufügen oder entfernen | `POST /rustfs/admin/v5/groups?groupId={group}` / `POST /rustfs/admin/v5/groups/{group}:addMembers` / `POST /rustfs/admin/v5/groups/{group}:removeMembers` | `members` · `etag` (`addMembers`, `removeMembers`) |
| Gruppe aktivieren oder deaktivieren | `POST /rustfs/admin/v5/groups/{group}:enable` / `POST /rustfs/admin/v5/groups/{group}:disable` | `{"etag":"<etag>"}` · Erfordert `admin:EnableGroup` / `admin:DisableGroup`. |
| Gruppe löschen | `DELETE /rustfs/admin/v5/groups/{group}?etag={etag}` | Schlägt fehl, solange die Gruppe noch Mitglieder hat. |

Body für die Aktualisierung der Mitgliedschaft:

```json
{
  "etag": "<etag>",
  "members": ["users/alice", "users/bob"]
}
```

Lesen Sie vor Änderungen das aktuelle `etag` der Gruppe. Temporäre Benutzer und das Root-Konto können keiner Gruppe beitreten.

## Richtlinien zuweisen

Richtlinienzuordnungen verbinden eine benannte Richtlinie mit einem Benutzer oder einer Gruppe:

| Operation | Methode und Pfad | Hinweise |
| --- | --- | --- |
| Richtlinie für Benutzer oder Gruppe setzen | `POST /rustfs/admin/v5/policyBindings:replace` | `principal`, `policies`, `etag` |
| Richtlinien zuordnen | `POST /rustfs/admin/v5/policyBindings:attach` | `{"principal":"users/alice","policies":["policies/readonly"],"etag":"<etag>"}` |
| Richtlinien entfernen | `POST /rustfs/admin/v5/policyBindings:detach` | `principal`, `policies`, `etag` |
| Richtlinienzuordnungen auflisten | `POST /rustfs/admin/v5/policyBindings:search` | Zeigt, welche Benutzer und Gruppen welche Richtlinien haben. |

## Richtliniendokumente verwalten

| Operation | Methode und Pfad | Hinweise |
| --- | --- | --- |
| Richtlinien auflisten | `GET /rustfs/admin/v5/policies` | Für Details ist `admin:GetPolicy` erforderlich. |
| Richtliniendetails | `GET /rustfs/admin/v5/policies/{policy}` | Gibt das JSON-Dokument zurück. |
| Richtlinie anlegen oder ersetzen | `POST /rustfs/admin/v5/policies?policyId={policy}` / `PATCH /rustfs/admin/v5/policies/{policy}?updateMask=document` | `document` · PATCH `name`, `etag`, `document` |
| Richtlinie löschen | `DELETE /rustfs/admin/v5/policies/{policy}?etag={etag}` | Erfordert `admin:DeletePolicy`. |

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
