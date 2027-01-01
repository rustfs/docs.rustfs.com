---
title: "Architecture du stockage distribué de RustFS"
description: "Découvrez comment RustFS place les objets, répartit les fragments et détermine les quorums de lecture et d’écriture."
---

Un cluster **RustFS** regroupe les disques en pools de stockage. Chaque pool contient un ou plusieurs ensembles de codage. RustFS 1.1.0 exige le même nombre de disques par ensemble dans tout le cluster. Le nombre d’ensembles peut varier selon le pool.

## Placement des objets et des fragments

Dans un pool, RustFS associe la clé d’objet à un ensemble. Le codage d’effacement de Reed–Solomon découpe chaque bloc en fragments de données et ajoute des fragments de parité. Une autre fonction répartit les fragments sur les disques de cet ensemble. RustFS enregistre cette répartition dans `xl.meta` pour reconstruire les fragments manquants lors de la lecture et de la réparation.

## Exemple avec quatre disques

Avec quatre disques et `EC:2`, chaque bloc comporte deux fragments de données et deux de parité. Deux fragments valides quelconques du même bloc suffisent à le reconstruire. Les deux nombres étant égaux, le quorum d’écriture de base exige trois disques. Si deux disques deviennent indisponibles, les données peuvent rester récupérables alors que le quorum manque pour les nouvelles écritures.

Comptez les disques indisponibles dans chaque ensemble. La panne d’un nœud peut affecter plusieurs disques du même ensemble. Vérifiez [la taille des ensembles et la parité](../installation/requirement/ec-configuration.md) avant de choisir une topologie.

Consultez les [règles de placement](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/placement-repair-invariants.md) et la [spécification du codage d’effacement](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/erasure-coding.md) de RustFS 1.1.0.

## Stockage hybride et multicloud [#hybrid-cloud]

Déterminez le sens du transfert entre le cluster local et le déploiement dans le cloud. Utilisez la [migration à la demande](../administration/data/bucket/on-demand-migration.md) pour récupérer les objets manquants depuis une source distante. Pour conserver une deuxième copie de certaines versions, activez la gestion des versions des deux côtés et configurez la [réplication de compartiments](../administration/data/bucket/replication.md). Vérifiez le retard de réplication avant une bascule. Pour synchroniser la configuration et les identités entre déploiements RustFS, étudiez la [réplication de sites](../operations/high-availability/site-replication.md).
