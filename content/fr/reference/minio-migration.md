---
title: "Choisir une migration de MinIO vers RustFS"
description: "Comparez la copie par S3, la migration à la demande et les essais sur disque pour RustFS 1.1.0."
---

Pour pouvoir revenir à MinIO après le passage à **RustFS 1.1.0**, nous recommandons de copier les objets par S3 sur un stockage distinct. Relevez la version exacte de MinIO, l’empreinte de l’image ou la variante du binaire cible, la disposition des pools de stockage, le chiffrement et l’historique des versions.

## Choisir une méthode [#decision-table]

| Source et besoins | Méthode pour RustFS 1.1.0 | Points à vérifier |
| --- | --- | --- |
| MinIO peut servir les objets requis par S3 | Copier vers un cluster distinct avec l’[API S3](./s3-compatibility.md) | Comparez les clés, tailles, sommes de contrôle et lectures applicatives. Traitez séparément les anciennes versions, marqueurs de suppression, règles de conservation, politiques et identités. |
| Chargement à la première lecture ou par remplissage en arrière-plan | [Migration à la demande](../administration/data/bucket/on-demand-migration.md) vers un compartiment vide | Suspendez les modifications à la source ou réconciliez-les. Les objets locaux ne suivent plus la source. RustFS ne lui renvoie pas les écritures. |
| Disques MinIO non chiffrés, métadonnées `xl.meta` de version 1 à 3 | Les variantes `default` et `full` lisent ces métadonnées | Testez une copie isolée. Vérifiez chaque [ensemble de codage](./distributed-architecture.md). [RustFS 1.1.0](https://github.com/rustfs/rustfs/releases/tag/1.1.0) exige une largeur identique dans tous les pools de stockage. |
| Objets MinIO chiffrés côté serveur ou entrées IAM chiffrées par le KMS statique intégré | Les variantes standard ne peuvent pas importer directement ces objets ou identités chiffrés | Privilégiez une copie via un accès S3 autorisé. Vérifiez l’accès à la source et le chiffrement à destination. |
| Objets transférés vers un autre niveau de stockage, variante inconnue ou version source non testée | Réutilisation directe des disques non vérifiée | Gardez la source intacte. Testez la récupération et la restauration avant la bascule. |

## Variantes et portée des essais

La [spécification des formats de la version 1.1.0](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/minio-file-format-compat.md) décrit une variante distincte, `m-compatible`. Les binaires et images publiés ne l’intègrent pas. Cette variante exige la clé principale statique de MinIO pour lire les objets SSE-S3 et SSE-KMS. SSE-C exige la clé du client et ne bénéficie que de tests unitaires. Aucune variante ne permet l’importation directe d’objets chiffrés via KES, un module KMS ou MinKMS.

L’[environnement de test](https://github.com/rustfs/rustfs/blob/1.1.0/crates/rio-v2/tests/minio_fixture_lab/README.md) utilise MinIO `RELEASE.2025-09-07T16-13-09Z`. Les résultats ne concernent que les données et les variantes testées. Vérifiez séparément votre topologie, vos identifiants et vos charges de travail.

## Bascule et retour arrière

Suspendez les écritures et réconciliez les dernières modifications. Vérifiez la restauration de la sauvegarde et testez les applications avant de changer les points de terminaison. Conservez le déploiement MinIO initial. Si RustFS a reçu des écritures, réconciliez les nouvelles données et les suppressions avant de rediriger les clients vers MinIO. Ne redémarrez jamais MinIO sur les disques modifiés par RustFS pour revenir en arrière.
