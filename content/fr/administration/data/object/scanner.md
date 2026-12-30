---
title: "Analyse d’objets"
description: "Contrôlez le scanner en arrière-plan de RustFS, son cycle de détection de corruption silencieuse (bit rot) et les métriques qui confirment la poursuite des analyses."
---

Le scanner en arrière-plan parcourt les compartiments (buckets) et les disques, enregistre l’utilisation du stockage et peut placer des objets en file d’attente pour la réparation des données. Un cycle distinct exécute des vérifications approfondies de corruption silencieuse (bit rot). Cette page explique le rôle du scanner, la manière de réduire sa cadence et les métriques permettant de vérifier qu’il reste actif.

## Rôle du scanner

À chaque cycle, le scanner parcourt les objets et les répertoires, puis met à jour les données d’utilisation. Lorsqu’il détecte un élément de stockage nécessitant une réparation, il peut placer l’objet concerné en file d’attente pour la réparation des données. Celle-ci s’exécute selon sa propre planification. Consultez [Réparation des nœuds](/fr/operations/high-availability/node-healing) pour savoir comment les données reconstruites sont réécrites.

Les analyses approfondies de corruption silencieuse utilisent un intervalle distinct. `RUSTFS_SCANNER_BITROT_CYCLE_SECS` vaut par défaut `2592000` (30 jours). Définissez-la sur `0`, `true` ou `on` pour faire de chaque cycle une analyse approfondie, ou sur `false` ou `off` pour désactiver les analyses approfondies.

Les lectures peuvent également détecter une altération et soumettre une tâche de réparation. Ce chemin est distinct du cycle d’arrière-plan.

## Contrôler la cadence d’analyse

`RUSTFS_SCANNER_SPEED` sélectionne un profil prédéfini : `fastest`, `fast`, `default`, `slow` ou `slowest`. Ce profil définit le temps de pause du scanner entre deux objets, la durée de pause maximale et l’intervalle entre deux cycles. Surchargez les valeurs une par une si nécessaire :

| Variable | Valeur par défaut | Rôle |
| --- | --- | --- |
| `RUSTFS_SCANNER_DELAY` | profil prédéfini | Multiplicateur de pause, par exemple `30.0` |
| `RUSTFS_SCANNER_MAX_WAIT_SECS` | profil prédéfini | Durée de pause maximale, en secondes |
| `RUSTFS_SCANNER_CYCLE` | profil prédéfini | Intervalle entre deux cycles, en secondes. Exemple de surcharge : `3600` |
| `RUSTFS_SCANNER_IDLE_MODE` | `true` | Lorsqu’elle vaut `true`, le scanner limite automatiquement sa propre cadence |

Les budgets de cycle, le délai de démarrage et les plafonds de concurrence sont répertoriés dans la [référence des variables d’environnement](/fr/reference/environment-variables).

## Surveiller les analyses

Lorsque l’export OpenTelemetry est activé, utilisez les séries de métriques du scanner documentées dans [Observabilité](/fr/operations/observability) :

- `rustfs_scanner_cycles_total` compte les cycles terminés et comporte une étiquette indiquant le résultat.
- `rustfs_scanner_objects_scanned_total` compte les objets parcourus.
- `rustfs_scanner_inline_heal_total` compte les objets que le scanner a placés en file d’attente pour réparation.
- `rustfs_scanner_cycle_duration_seconds` indique la durée du dernier cycle terminé.

Si `rustfs_scanner_cycles_total` n’augmente plus, considérez le scanner comme bloqué et suivez la recommandation d’alerte figurant sur cette page. L’état en ligne de chaque disque est affiché dans la Console et avec `rc admin info disk local`, et non sous forme de métrique dédiée au scanner.

## Étapes suivantes

- [Remplacer un disque défaillant](/fr/troubleshooting/driver)
- [Récupérer un nœud défaillant](/fr/troubleshooting/node)
- [Surveiller la réparation des données](/fr/operations/high-availability/node-healing)
