---
title: "Utilisateurs, groupes et politiques"
description: "Administrez les utilisateurs et les groupes IAM de RustFS, rédigez des documents de politique JSON, utilisez les opérateurs de condition et les politiques intégrées."
---

Cette page couvre l’administration IAM au quotidien : création d’utilisateurs et de groupes, association de politiques et rédaction de documents de politique personnalisés.

## Prérequis

Connectez-vous avec un compte autorisé à gérer les utilisateurs, les groupes ou les stratégies concernés. Accordez uniquement les droits nécessaires à chaque tâche.

Sur l’hôte RustFS, créez un alias local avec [`rc`](/operations/rc). Saisissez vos identifiants à l’invite. Pour un accès distant, utilisez les adresses HTTPS de votre déploiement et limitez le port d’administration à un réseau de confiance.

```bash
rc alias set local http://localhost:9000 --admin-endpoint http://localhost:9001
```

## Gérer les utilisateurs

Dans la Console, ouvrez **Utilisateurs** pour créer un utilisateur ou modifier son état. Affichez ensuite la liste et les détails du compte en remplaçant `alice` par le nom choisi.

```bash
rc admin user ls local
rc admin user info local alice
```

:::note

Un nom d’utilisateur (clé d’accès) ne doit pas contenir d’espace et ne peut pas être identique à la clé d’accès racine. La clé secrète est obligatoire lors de la création d’un utilisateur.

:::

## Gérer les groupes

Dans **Groupes**, créez un groupe et sélectionnez ses membres. Les stratégies du groupe s’appliquent à tous ses membres. Le compte racine et les identités STS temporaires ne peuvent pas rejoindre un groupe. Retirez tous les membres avant de supprimer le groupe.

```bash
rc admin group ls local
rc admin group info local developers
```

## Associer des politiques

Vérifiez la stratégie avant de l’associer. Cet exemple ajoute `readonly` à `alice` et affiche les associations. Pour cibler un groupe, remplacez `--user alice` par `--group developers`.

```bash
rc admin policy info local readonly
rc admin policy attach local readonly --user alice
rc admin policy entities local
```

## Gérer les documents de politique

Ouvrez **Politiques** dans la Console pour consulter une stratégie ou en créer une à partir d’un document JSON. Vérifiez les actions et les ressources des exemples avant d’enregistrer. Utilisez `rc` pour afficher les stratégies et consulter l’aide sur le chargement d’un fichier local.

```bash
rc admin policy ls local
rc admin policy create --help
```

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
