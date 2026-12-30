---
title: "Utilisateurs, groupes et politiques"
description: "Administrez les utilisateurs et les groupes IAM de RustFS, rédigez des documents de politique JSON, utilisez les opérateurs de condition et les politiques intégrées."
---

Cette page couvre l’administration IAM au quotidien : création d’utilisateurs et de groupes, association de politiques et rédaction de documents de politique personnalisés.

## Prérequis

- Installez [`rc`](/fr/operations/rc) avant d’utiliser les commandes d’administration RustFS.
- Configurez un alias avec des identifiants autorisés à effectuer les actions `admin:*` correspondantes.

## Gérer les utilisateurs

Les utilisateurs se gèrent depuis la Console (section **Identity** de la navigation de gauche), avec `rc admin` ou via l’API REST d’administration. Les points de terminaison d’administration natifs se trouvent sous le préfixe `/rustfs/admin/v5`. Les requêtes doivent être signées (AWS Signature V4) par un identifiant dont les politiques autorisent l’action `admin:*` correspondante.

| Opération | Méthode et chemin | Remarques |
| --- | --- | --- |
| Créer ou mettre à jour un utilisateur | `POST /rustfs/admin/v5/users?userId={user}` / `POST /rustfs/admin/v5/users/{user}:resetSecret` | `{"secretKey":"<secret>"}` / `{"newSecretKey":"<secret>","etag":"<etag>"}` |
| Lister les utilisateurs | `GET /rustfs/admin/v5/users` | Exige `admin:ListUsers`. |
| Détail d’un utilisateur | `GET /rustfs/admin/v5/users/{user}` | Exige `admin:GetUser`. |
| Activer ou désactiver un utilisateur | `POST /rustfs/admin/v5/users/{user}:enable` / `POST /rustfs/admin/v5/users/{user}:disable` | `{"etag":"<etag>"}` · Vous ne pouvez pas modifier l’état de l’identifiant qui effectue l’appel. |
| Supprimer un utilisateur | `DELETE /rustfs/admin/v5/users/{user}?etag={etag}` | Exige `admin:DeleteUser`. |
| Exporter les données IAM | `POST /rustfs/admin/v5/iamExports` | `include` → `Operation` |
| Importer les données IAM | `POST /rustfs/admin/v5/iamImports` | `upload`, `validateOnly`, `planId` → `Operation` |

:::note

Un nom d’utilisateur (clé d’accès) ne doit pas contenir d’espace et ne peut pas être identique à la clé d’accès racine. La clé secrète est obligatoire lors de la création d’un utilisateur.

:::

## Gérer les groupes

Les groupes rassemblent des utilisateurs afin qu’une seule association de politique couvre tous les membres. L’appartenance et l’état d’un groupe se gèrent avec ces points de terminaison (la Console propose les équivalents sous **Identity**) :

| Opération | Méthode et chemin | Remarques |
| --- | --- | --- |
| Lister les groupes | `GET /rustfs/admin/v5/groups` | Exige `admin:ListGroups`. |
| Détail d’un groupe | `GET /rustfs/admin/v5/groups/{group}` | Exige `admin:GetGroup`. |
| Ajouter ou retirer des membres | `POST /rustfs/admin/v5/groups?groupId={group}` / `POST /rustfs/admin/v5/groups/{group}:addMembers` / `POST /rustfs/admin/v5/groups/{group}:removeMembers` | `members` · `etag` (`addMembers`, `removeMembers`) |
| Activer ou désactiver un groupe | `POST /rustfs/admin/v5/groups/{group}:enable` / `POST /rustfs/admin/v5/groups/{group}:disable` | `{"etag":"<etag>"}` · Exige `admin:EnableGroup` / `admin:DisableGroup`. |
| Supprimer un groupe | `DELETE /rustfs/admin/v5/groups/{group}?etag={etag}` | Échoue tant que le groupe contient encore des membres. |

Corps de mise à jour de l’appartenance :

```json
{
  "etag": "<etag>",
  "members": ["users/alice", "users/bob"]
}
```

Lisez le `etag` du groupe avant de modifier les membres. Les utilisateurs temporaires et le compte racine ne peuvent pas rejoindre un groupe.

## Associer des politiques

Une association relie une politique nommée à un utilisateur ou à un groupe :

| Opération | Méthode et chemin | Remarques |
| --- | --- | --- |
| Définir la politique d’un utilisateur ou d’un groupe | `POST /rustfs/admin/v5/policyBindings:replace` | `principal`, `policies`, `etag` |
| Associer des politiques | `POST /rustfs/admin/v5/policyBindings:attach` | `{"principal":"users/alice","policies":["policies/readonly"],"etag":"<etag>"}` |
| Dissocier des politiques | `POST /rustfs/admin/v5/policyBindings:detach` | `principal`, `policies`, `etag` |
| Lister les associations de politiques | `POST /rustfs/admin/v5/policyBindings:search` | Indique quels utilisateurs et groupes possèdent quelles politiques. |

## Gérer les documents de politique

| Opération | Méthode et chemin | Remarques |
| --- | --- | --- |
| Lister les politiques | `GET /rustfs/admin/v5/policies` | Le détail exige le périmètre `admin:GetPolicy`. |
| Détail d’une politique | `GET /rustfs/admin/v5/policies/{policy}` | Renvoie le document JSON. |
| Créer ou remplacer une politique | `POST /rustfs/admin/v5/policies?policyId={policy}` / `PATCH /rustfs/admin/v5/policies/{policy}?updateMask=document` | `document` · PATCH `name`, `etag`, `document` |
| Supprimer une politique | `DELETE /rustfs/admin/v5/policies/{policy}?etag={etag}` | Exige `admin:DeletePolicy`. |

## Format du document de politique [#policy-document-format]

Un document de politique est un objet JSON comportant les champs `Version` et `Statement`. La seule valeur acceptée pour `Version` est `2012-10-17`.

Chaque instruction prend en charge :

| Champ | Obligatoire | Description |
| --- | --- | --- |
| `Sid` | Non | Identifiant de l’instruction. |
| `Effect` | Oui | `Allow` ou `Deny`. |
| `Action` | Oui (ou `NotAction`) | Noms d’actions ; les caractères génériques sont autorisés (par exemple `s3:Get*`). |
| `NotAction` | Non | Correspond à toutes les actions sauf celles de la liste. |
| `Resource` | Oui pour les actions S3 (ou `NotResource`) | ARN de la forme `arn:aws:s3:::bucket` ou `arn:aws:s3:::bucket/prefix/*`. |
| `NotResource` | Non | Correspond à toutes les ressources sauf celles de la liste. |
| `Condition` | Non | Opérateurs de condition indexés par des clés de contexte. |

Les noms d’actions portent un préfixe d’espace de noms : `s3:*` pour les opérations sur les objets et les compartiments (par exemple `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`, `s3:GetBucketLocation`, `s3:ListAllMyBuckets`), `admin:*` pour les opérations de gestion, `sts:AssumeRole` pour STS et `kms:*` pour la gestion des clés.

Les opérateurs de condition pris en charge sont : `StringEquals`, `StringNotEquals`, `StringEqualsIgnoreCase`, `StringNotEqualsIgnoreCase`, `StringLike`, `StringNotLike`, `ArnEquals`, `ArnNotEquals`, `ArnLike`, `ArnNotLike`, `BinaryEquals`, `IpAddress`, `NotIpAddress`, `Null`, `Bool`, `NumericEquals`, `NumericNotEquals`, `NumericLessThan`, `NumericLessThanEquals`, `NumericGreaterThan`, `NumericGreaterThanEquals`, `DateEquals`, `DateNotEquals`, `DateLessThan`, `DateLessThanEquals`, `DateGreaterThan` et `DateGreaterThanEquals`. Tout opérateur peut recevoir le suffixe `IfExists` (la condition est satisfaite lorsque la clé de contexte référencée est absente).

### Exemple : accès en lecture seule à un compartiment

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

### Exemple : lecture et écriture limitées à un préfixe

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

### Exemple : accès complet, suppression refusée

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

Un `Deny` explicite l’emporte toujours sur `Allow` : la seconde instruction s’applique donc aux opérations de suppression, même si `s3:*` les inclut. Voir la [sémantique d’évaluation](./index.md#policy-evaluation-semantics).

:::

## Politiques intégrées

RustFS définit cinq politiques intégrées, associables sans les créer au préalable :

| Politique | Autorisations |
| --- | --- |
| `readwrite` | Toutes les actions S3 (`s3:*`) sur toutes les ressources, plus `sts:AssumeRole`. |
| `readonly` | `s3:GetBucketLocation`, `s3:GetObject` et `s3:GetBucketQuota` sur toutes les ressources, plus `sts:AssumeRole`. |
| `writeonly` | `s3:PutObject` sur toutes les ressources, plus `sts:AssumeRole`. |
| `diagnostics` | Actions d’administration de diagnostic (`admin:Profiling`, `admin:ServerTrace`, `admin:ConsoleLog`, `admin:ServerInfo`, `admin:TopLocksInfo`, `admin:OBDInfo`, `admin:Prometheus`, `admin:BandwidthMonitor`), plus `sts:AssumeRole`. |
| `consoleAdmin` | Toutes les actions d’administration (`admin:*`), toutes les actions KMS (`kms:*`), toutes les actions S3 (`s3:*`), plus `sts:AssumeRole`. |

:::warning

La politique intégrée `readonly` ne comprend ni `s3:ListBucket` ni `s3:ListAllMyBuckets`. L’autorisation `s3:GetBucketLocation` vous permet de voir les noms des compartiments dans RustFS, et `s3:GetObject` vous permet de récupérer des objets dont vous connaissez la clé. Pour lister les objets d’un compartiment, ajoutez une politique personnalisée accordant `s3:ListBucket` sur ce compartiment.

:::
