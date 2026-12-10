---
title: "Pannes de disque"
description: "Remplacez un disque défaillant et laissez RustFS réparer les données manquantes sur le disque de remplacement."
---

RustFS utilise le codage d’effacement pour que les données restent lisibles et inscriptibles lorsque certains disques tombent en panne. Après le remplacement d’un disque défaillant, RustFS y répare automatiquement les données manquantes. Pour l’état de la réparation et les tâches manuelles de réparation, consultez [Réparation des données des nœuds](/fr/operations/high-availability/node-healing).

Remplacez `/data/rustfs0` et `/dev/sdb` par le point de montage et le périphérique correspondant au disque défaillant. Confirmez le nom du périphérique avant de le formater : `mkfs.xfs` efface l’intégralité du périphérique sélectionné.

## 1. Arrêter RustFS et démonter le disque défaillant

Démontez le système de fichiers défaillant. S’il possède plusieurs points de montage, démontez chacun d’eux.

```bash
sudo umount /data/rustfs0
```

:::note[Périphérique occupé]

Si `umount` signale que le périphérique est occupé, arrêtez RustFS ainsi que tout autre processus qui utilise encore ce point de montage, puis réexécutez `umount`.

```bash
sudo systemctl stop rustfs
```

:::

## 2. Remplacer et préparer le disque

Installez un disque de remplacement au moins aussi grand que le disque défaillant. Utilisez XFS, le même système de fichiers que les autres disques RustFS. La page [Préparation des disques](/fr/installation/requirement/disk-preparation) explique comment identifier le périphérique et choisir une étiquette unique.

```bash
sudo mkfs.xfs -f -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

## 3. Monter le disque de remplacement au chemin d’origine

Le point de montage doit rester identique au chemin figurant dans `RUSTFS_VOLUMES` (dans `/etc/default/rustfs`). Montez le disque par UUID de système de fichiers afin qu’un redémarrage ne puisse pas associer le mauvais disque si les noms de périphériques changent.

```ini title="/etc/fstab"
UUID=<filesystem-uuid> /data/rustfs0 xfs defaults,noatime,nodiratime 0 0
```

Relevez l’UUID après le formatage :

```bash
sudo blkid -s UUID -o value /dev/sdb
```

Vérifiez `/etc/fstab`, puis montez toutes les entrées et confirmez le chemin :

```bash
sudo mount -a
findmnt /data/rustfs0
```

Démarrez RustFS une fois le disque de remplacement monté :

```bash
sudo systemctl start rustfs
```

Confirmez que le système de fichiers dispose d’espace libre :

```bash
df -hT /data/rustfs0
```

:::note[Échec du montage]

Si le montage échoue, vérifiez que l’UUID figurant dans `/etc/fstab` correspond au nouveau système de fichiers.

:::

## 4. Surveiller la réparation des données

```bash
journalctl -u rustfs -f
tail -f /var/log/rustfs/rustfs.log
```

Dès que RustFS détecte un disque fraîchement formaté sur un point de montage connu, il met en file d’attente la réparation des données manquantes. Vous pouvez également vérifier l’état des disques dans la Console, ou suivre la file de réparation avec `rc` comme décrit dans [Réparation des données des nœuds](/fr/operations/high-availability/node-healing).

La réparation des données lit les shards sains et écrit les données reconstituées ; l’utilisation des disques et du réseau peut donc augmenter pendant son exécution. Une fois le cycle terminé, les journaux signalent le succès ou listent les objets dont la réparation a échoué.

## 5. Vérifications de suivi

- Si plusieurs disques d’un même lot de fabrication tombent en panne, inspectez plus souvent les disques restants de ce lot.
- Répétez cette procédure en exercice afin que votre équipe sache la suivre lors d’un incident.
- Lorsque plusieurs disques tombent en panne simultanément, planifiez une fenêtre de maintenance afin que le remplacement et la réparation n’entrent pas en concurrence avec le trafic de pointe.

## Étapes suivantes

- [Récupérer un nœud défaillant](/fr/troubleshooting/node)
- [Surveiller la réparation des données](/fr/operations/high-availability/node-healing)
