---
title: "Étendre un pool de stockage RustFS"
description: "Ajoutez un pool de stockage à un cluster RustFS et vérifiez la topologie étendue depuis la Console ou avec rc."
---

Ajoutez un pool de stockage à un cluster **RustFS** sous Linux avec systemd. Choisissez une seule méthode : l’**extension à froid** avec un redémarrage coordonné et une brève interruption, ou l’**extension à chaud (bêta)** pour continuer à traiter les requêtes S3 pendant l’ajout du pool.

## Respecter la largeur de bande et la parité existantes

**Les trois paramètres doivent être identiques pour les pools existants et le nouveau pool.** Comparez les valeurs effectives, même si RustFS les détermine automatiquement. La largeur de bande correspond au nombre de disques par groupe de codage d’effacement, et non par pool. Les nouveaux disques doivent former des groupes complets de cette largeur.

| Variable d’environnement | Valeur à respecter | Exemple |
| --- | --- | --- |
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | Disques par groupe de codage | `4` |
| `RUSTFS_STORAGE_CLASS_STANDARD` | Fragments de parité pour `STANDARD` | `EC:2` |
| `RUSTFS_STORAGE_CLASS_RRS` | Fragments de parité pour `REDUCED_REDUNDANCY` | `EC:1` |

Vérifiez la disposition active dans la Console et comparez les fichiers de démarrage à la [configuration du codage d’effacement (EC)](../../installation/requirement/ec-configuration.md). Ne modifiez pas la disposition existante pour reproduire l’exemple. Sauvegardez les données critiques et la configuration, relevez les pools et leur capacité, puis vérifiez l’état du cluster, le DNS, la synchronisation des horloges et la connectivité entre les nœuds sur le port `9000`.

## Préparer les disques et installer RustFS pour les deux méthodes

Dans cet exemple, `rustfs-node2` (pool 1) rejoint `rustfs-node1` (pool 0). Chaque nœud possède quatre disques. Quelle que soit la méthode, effectuez ces étapes **uniquement sur le nouveau nœud**.

### Préparer quatre disques vierges

Identifiez les disques par numéro de série avec `lsblk -o NAME,SERIAL,SIZE,FSTYPE,MOUNTPOINTS`. Suivez le [guide Linux](../../installation/linux/prerequisites-and-service.md) pour formater **uniquement les nouveaux disques vierges** en XFS et les monter de façon persistante via `/etc/fstab`, un par répertoire. Vérifiez que les quatre points de montage correspondent à des périphériques distincts et non à de simples répertoires du système de fichiers racine :

```bash
for path in /data/rustfs{1..4}; do
  findmnt --mountpoint "$path" -o SOURCE,TARGET,FSTYPE,OPTIONS || break
done
```

### Installer le service sans le démarrer

Installez la même version de RustFS que sur le pool 0 et [configurez l’unité systemd](../../installation/linux/prerequisites-and-service.md). Accordez au compte de service les droits de lecture et d’écriture sur les quatre points de montage. Exécutez `sudo systemctl daemon-reload` et vérifiez que `systemctl is-active rustfs` renvoie `inactive`. Reprenez les identifiants et les paramètres EC du cluster. Indiquez la **topologie cible complète** dans le fichier de démarrage du nouveau nœud :

```ini title="/etc/default/rustfs"
RUSTFS_VOLUMES="http://rustfs-node1:9000/data/rustfs{1...4}/mnmd http://rustfs-node2:9000/data/rustfs{1...4}/mnmd"
```

:::warning[Ne créez pas de déploiement indépendant]

Conservez les expressions existantes dans leur ordre initial et ajoutez la nouvelle après une espace. Ne démarrez jamais le nouveau nœud avec ses seuls disques : un identifiant de déploiement différent pourrait empêcher le pool de rejoindre le cluster.

:::

## Extension à froid

```mermaid
flowchart LR
  A["rustfs-node1: stop"] --> B["RUSTFS_VOLUMES: 0 + 1"]
  B --> C["rustfs-node1: start"]
  B --> D["rustfs-node2: start"]
  C --> E["Pools 0 and 1 online"]
  D --> E
```

1. Préparez les disques et le service comme indiqué ci-dessus. Suspendez le trafic client, puis exécutez `sudo systemctl stop rustfs` sur **tous les nœuds existants**. L’interruption commence ici.
2. Mettez à jour `/etc/default/rustfs` sur chaque nœud existant. Comparez la valeur complète de `RUSTFS_VOLUMES` et les trois paramètres de disposition avec ceux du nouveau nœud.
3. Lancez `sudo systemctl start rustfs` en parallèle sur **tous les anciens et nouveaux nœuds**. N’attendez pas qu’un nœud soit prêt pour démarrer les autres.
4. Vérifiez que `systemctl is-active rustfs` renvoie `active` partout. Effectuez les vérifications des pools et de S3 ci-dessous avant de rétablir le trafic client.

## Extension à chaud (bêta)

Préparez les disques et le service comme indiqué précédemment, mais **laissez les nœuds existants en fonctionnement**. Utilisez une version qui propose **Cluster Management > Pool Management > Expansion** dans la Console. Pour une saisie directe dans la Console, RustFS doit pouvoir écrire dans le fichier de démarrage (`/etc/default/rustfs` ou le chemin défini par `RUSTFS_CONFIG_FILE`) pour conserver la modification.

```mermaid
sequenceDiagram
    participant C as Console
    participant A as rustfs-node1
    participant B as rustfs-node2
    C->>A: Enter Maintenance Mode
    B->>A: Join (0 + 1)
    Note over B: Standby
    C->>A: Check Configuration
    C->>A: Run Preflight Check
    A->>B: Preflight
    B-->>A: Ready for hot reload
    C->>A: Exit Maintenance & Hot-Reload
    A->>B: Activate
    A-->>C: Pools 0 and 1 online
```

1. Sur le cluster existant, sélectionnez **Enter Maintenance Mode**. Les lectures et écritures S3 continuent, mais la topologie est verrouillée. Vous ne pouvez lancer ni rééquilibrage ni mise hors service.
2. Démarrez **uniquement le nouveau nœud** avec la configuration cible complète : `sudo systemctl start --no-block rustfs`. Il reste en attente d’activation. Suivez le démarrage avec `sudo journalctl -u rustfs -f`. Ne l’ajoutez pas encore à l’équilibreur de charge des clients.
3. Sous **Target Storage Pool Configuration**, saisissez dans **Target RUSTFS_VOLUMES** la liste complète séparée par des espaces. Copiez le contenu entre guillemets de l’exemple, sans le nom de la variable ni les guillemets. Ne saisissez pas uniquement le nouveau pool.
4. Sélectionnez **Check Configuration**, puis **Run Preflight Check**. En cas d’échec, corrigez les écarts signalés ou attendez la fin de l’initialisation des disques, puis relancez les deux contrôles. Ne poursuivez que si tous les nœuds sont prêts pour le rechargement à chaud.
5. Sélectionnez **Exit Maintenance & Hot-Reload**. Vérifiez que le mode maintenance est désactivé et que chaque fichier de démarrage contient la valeur étendue de `RUSTFS_VOLUMES`. Effectuez les contrôles ci-dessous avant de diriger du trafic vers le nouveau nœud.

## Vérifier l’extension à froid ou à chaud

Dans **Pool Management**, vérifiez que les deux pools sont actifs et en ligne, que les huit disques sont en ligne et que le gain de capacité est conforme aux prévisions. Les anciennes versions de la Console affichent aussi le nombre de pools et leur capacité sous **Rebalance**.

![Vue Rebalance avec deux pools et leur capacité totale](./images/pool-expansion-console.png)

Configurez l’alias `rustfs` dans [`rc`](../rc.mdx) pour votre point de terminaison S3 habituel. Comparez la liste à l’état initial et consultez le nouveau pool par son identifiant, numéroté à partir de zéro (`1` ici) :

```bash
rc admin pool list rustfs
rc admin pool status rustfs 1 --by-id
```

Lisez un objet connu créé avant l’extension. Dans un répertoire de travail vide, testez ensuite l’envoi et le téléchargement d’un nouvel objet dans un compartiment de test existant accessible en lecture et en écriture :

```bash
key="rustfs/my-bucket/expansion-$(date +%s)/hello.txt"
printf 'RustFS pool expansion\n' > hello.txt
rc cp ./hello.txt "$key" &&
  rc cp "$key" ./downloaded.txt &&
  cmp hello.txt downloaded.txt
```

Si les contenus sont identiques, `cmp` se termine avec le code `0` sans rien afficher. Ce test vérifie l’accès S3, pas le placement de l’objet dans un pool précis.

## Étapes suivantes

Les objets existants restent dans leur pool d’origine jusqu’au [rééquilibrage des données](./data-rebalancing.md). `rc admin expand` gère le rééquilibrage et ne crée pas de pool. Pour Kubernetes, utilisez la [configuration des pools avec Helm](../../installation/cloud-native/index.md) plutôt que les fichiers systemd. Consultez le [guide illustré](https://rustfs.com/blog/pool-expansion-cold-and-hot-expansion/) pour voir les captures de la Console.
