---
title: "Apache Pulsar"
description: "Déchargez le backlog froid des topics Pulsar de BookKeeper vers un compartiment RustFS grâce au stockage hiérarchisé."
---

Ce guide connecte [Apache Pulsar](https://github.com/apache/pulsar) à **RustFS** via son offloader S3 de stockage hiérarchisé (tiered storage). Vous allez exécuter un broker autonome dont le déchargement pointe vers un compartiment (bucket) RustFS, produire des messages, déclencher un déchargement de ledger, puis relire les messages déchargés depuis le compartiment. Le flux a été vérifié avec `apachepulsar/pulsar-all:4.0.4`, qui décharge un topic vers RustFS et assure les lectures à froid depuis celui-ci.

Vous avez besoin de Docker. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Architecture

```mermaid
flowchart LR
	Producer["pulsar-client produce"] --> Broker["Pulsar standalone"]
	Broker -->|"hot ledgers"| BK["BookKeeper"]
	Broker -->|"offload ledgers"| RustFS["RustFS :9000"]
	Consumer["pulsar-client consume"] -->|"cold reads"| Broker
```

Les anciens ledgers sont chargés (upload) dans le compartiment sous forme de blocs de données `<offloader-id>-ledger-<n>` accompagnés d’un petit objet `-index`. Lorsqu’un consommateur demande des messages qui ne sont plus dans BookKeeper, le broker les relit de façon transparente depuis le compartiment.

## 1. Démarrer le broker autonome avec déchargement

L’image simple `apachepulsar/pulsar` n’embarque pas les paquets d’offloader et échoue avec `No offloader found for driver 'S3'` — utilisez l’image `pulsar-all`, qui les inclut. La mémoire tas (heap) du broker est plafonnée à une valeur réduite :

```bash
docker run -d --name pulsar -p 6650:6650 -p 8080:8080 \
  -e ACCESS_KEY_ID=<your-access-key> \
  -e ACCESS_KEY_SECRET=<your-secret-key> \
  -e PULSAR_MEM="-Xms512m -Xmx512m" \
  --entrypoint bash apachepulsar/pulsar-all:4.0.4 -c '
    sed -i -e "s|^managedLedgerMaxEntriesPerLedger=.*|managedLedgerMaxEntriesPerLedger=100|" \
           -e "s|^managedLedgerMinLedgerRolloverTimeMinutes=.*|managedLedgerMinLedgerRolloverTimeMinutes=1|" \
           /pulsar/conf/standalone.conf
    printf "\nmanagedLedgerOffloadDriver=S3\nmanagedLedgerOffloadBucket=my-bucket\nmanagedLedgerOffloadServiceEndpoint=http://<your-rustfs-endpoint>:9000\nmanagedLedgerOffloadRegion=us-east-1\n" >> /pulsar/conf/standalone.conf
    exec bin/pulsar standalone -nss
  '
```

Les deux modifications `managedLedger*` réduisent la taille des ledgers afin qu’un basculement survienne pendant la démonstration ; le bloc ajouté active le déchargement.

:::note[Le pilote S3 lit les clés managedLedgerOffload*, pas s3ManagedLedgerOffload*]

Pour le pilote `S3`, l’offloader lit les clés génériques `managedLedgerOffloadBucket`, `managedLedgerOffloadServiceEndpoint` et `managedLedgerOffloadRegion`. Les noms `s3ManagedLedgerOffload*` appartiennent au pilote `aws-s3` et sont ignorés ici — avec eux, l’offloader échoue avec `NullPointerException: endpoint`. Il en va de même pour les identifiants : le pilote `S3` lit les variables d’environnement `ACCESS_KEY_ID` et `ACCESS_KEY_SECRET`, et non la paire `AWS_*`.

:::

Attendez le démarrage du broker :

```bash
docker logs -f pulsar 2>&1 | grep -m1 "The ledger offloader was created"
```

## 2. Produire des messages et maintenir le topic actif

Les topics sans abonnement (subscription) sont supprimés en quelques minutes par le nettoyage des topics inactifs, ce qui interrompt la démonstration en cours de route. Produisez un premier lot, puis créez un abonnement durable qui maintient le topic enregistré :

```bash
docker exec pulsar bin/pulsar-client produce -m "hello rustfs offload" -n 300 \
  persistent://public/default/rustfs-test
```

```text
300 messages successfully produced
```

```bash
timeout 30 docker exec pulsar bin/pulsar-client consume -s keepalive -n 1 -p Earliest \
  persistent://public/default/rustfs-test
```

## 3. Faire basculer un ledger et déclencher le déchargement

Un ledger ne bascule que si une écriture survient après `managedLedgerMinLedgerRolloverTimeMinutes` — la vérification s’effectue à l’écriture, et non en tâche de fond. Attendez au moins une minute, produisez un autre lot pour forcer le basculement, puis déchargez tout ce qui précède le dernier kilooctet :

```bash
sleep 65
docker exec pulsar bin/pulsar-client produce -m "rollover" -n 120 \
  persistent://public/default/rustfs-test
docker exec pulsar bin/pulsar-admin topics offload -s 1K \
  persistent://public/default/rustfs-test
```

```text
Offload triggered for persistent://public/default/rustfs-test for messages before 11:0:-1
```

Le déchargement prend quelques instants — attendez la fin :

```bash
sleep 30
docker exec pulsar bin/pulsar-admin topics offload-status \
  persistent://public/default/rustfs-test
```

```text
Offload was a success
```

Confirmez que les objets de ledger sont bien enregistrés dans RustFS — bloc de données et index, à la racine du compartiment :

```bash
aws s3 ls s3://my-bucket/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000 | grep ledger
```

```text
2026-10-25 02:34:49      21057 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9
2026-10-25 02:34:49        214 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9-index
```

## 4. Relire les messages déchargés

Consommez depuis la position la plus ancienne avec un nouvel abonnement. Le premier ledger ne réside plus que dans RustFS ; chaque message renvoyé par le broker est donc une lecture à froid depuis le compartiment :

```bash
timeout 90 docker exec pulsar bin/pulsar-client consume -s coldread -n 420 -p Earliest \
  persistent://public/default/rustfs-test 2>&1 | grep -c "^-----"
```

```text
420
```

Les 420 messages — les 300 du ledger déchargé plus les 120 du ledger actif — sont restitués depuis le compartiment.

![Objets de ledger Pulsar déchargés dans la Console RustFS](./images/rustfs-pulsar-offload.png)

## 5. Arrêter ou réinitialiser

Pour arrêter le broker tout en conservant les objets du compartiment :

```bash
docker rm -f pulsar
```

Pour supprimer les ledgers déchargés :

```bash
aws s3 rm s3://my-bucket/ --recursive --exclude "*" --include "*ledger*" \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Dépannage

### `No offloader found for driver 'S3'. Please make sure you dropped the offloader nar packages`

L’image n’inclut pas les archives NAR de l’offloader. Utilisez `apachepulsar/pulsar-all` comme indiqué à l’étape 1.

### `NullPointerException: endpoint` lors du déchargement

L’offloader n’a trouvé aucun point de terminaison de service — les clés `managedLedgerOffload*` manquent ou ont été écrites avec les noms `s3ManagedLedgerOffload*` du pilote `aws-s3`. Ajoutez le bloc exact de l’étape 1 et redémarrez.

### `Couldn't get the access key id.` dans le journal du broker

Le pilote `S3` ne lit pas `AWS_ACCESS_KEY_ID`. Exportez `ACCESS_KEY_ID` et `ACCESS_KEY_SECRET` sur le conteneur du broker.

### `Topic ... not found` pendant la démonstration

Le nettoyage des topics inactifs a supprimé le topic faute d’abonnement. Relancez l’étape 2 et conservez l’abonnement `keepalive`.

### `Offload was a success` mais aucun objet n’apparaît

Seuls les ledgers fermés antérieurs au seuil de taille sont chargés, et un ledger bascule lors de l’écriture suivante après l’âge minimal. Produisez un autre lot, puis déclenchez à nouveau le déchargement.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/administration/protocols/s3) avant d’activer des seuils de déchargement automatiques sur les espaces de noms.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/security-compliance/iam/access-token).
- Suivez la [documentation du stockage hiérarchisé de Pulsar](https://pulsar.apache.org/docs/next/cookbooks-tiered-storage/) pour les seuils d’espace de noms, les politiques de rétention et les brokers multi-nœuds avec le même compartiment.
