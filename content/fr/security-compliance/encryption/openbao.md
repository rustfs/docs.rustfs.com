---
title: "OpenBao"
description: "Déployez OpenBao comme KMS externe pour le SSE-KMS de RustFS via le backend Vault Transit."
---

[OpenBao](https://github.com/openbao/openbao) est le fork open source de HashiCorp Vault. RustFS gère les clés SSE-KMS via un KMS externe à l’aide de son backend Vault Transit, et OpenBao conserve la même surface d’API — aucune modification du code RustFS n’est nécessaire : l’intégration repose uniquement sur la configuration. Ce guide déploie OpenBao, prépare les moteurs de secrets et un jeton de moindre privilège, configure RustFS, puis vérifie SSE-KMS de bout en bout. Ce flux a été vérifié avec RustFS `1.0.5` et OpenBao `2.7.2`.

Vous avez besoin de Docker sur l’hôte OpenBao et d’un serveur RustFS 1.0.5 ou supérieur. Ce guide décrit un déploiement mono-nœud destiné aux tests d’intégration ; en production, il faut en plus un déploiement OpenBao en cluster avec un descellement (unseal) géré, comme indiqué à la fin de cette page.

## Architecture

```mermaid
flowchart LR
	Console["Console / S3 API"] --> RustFS["RustFS"]
	RustFS -->|"wrap, unwrap, rewrap<br>Transit key ops"| OpenBao["OpenBao :8200"]
	RustFS -->|"key metadata<br>KV v2 CAS"| OpenBao
	OpenBao -->|"raft storage"| Disk["Sealed storage"]
```

RustFS génère localement les clés de données propres à chaque objet et les enveloppe via le moteur Transit d’OpenBao ; les métadonnées de cycle de vie des clés sont conservées dans un montage KV v2 avec des écritures CAS (compare-and-set). OpenBao détient les versions des clés principales — si OpenBao devient indisponible, les nouvelles écritures SSE-KMS et les lectures d’objets chiffrés sont interrompues jusqu’à ce qu’il soit de nouveau joignable et descellé.

## 1. Déployer OpenBao avec TLS et le stockage Raft

RustFS refuse le HTTP en clair vers le KMS : le démarrage échoue avec `Vault Transit requires HTTPS outside explicit development mode`. Configurez OpenBao avec TLS dès le départ. Créez l’arborescence et une configuration avec le stockage Raft intégré :

```bash
mkdir -p /data/openbao/{data,config,tls}
openssl req -x509 -newkey rsa:4096 -sha256 -days 825 -nodes \
  -keyout /data/openbao/tls/ca-key.pem -out /data/openbao/tls/ca.pem \
  -subj "/CN=openbao-demo-ca"
openssl req -newkey rsa:2048 -nodes -keyout /data/openbao/tls/server-key.pem \
  -out /data/openbao/tls/server.csr -subj "/CN=openbao-host"
openssl x509 -req -in /data/openbao/tls/server.csr \
  -CA /data/openbao/tls/ca.pem -CAkey /data/openbao/tls/ca-key.pem \
  -CAcreateserial -out /data/openbao/tls/server-cert.pem -days 825 -sha256 \
  -extfile <(printf "subjectAltName=IP:127.0.0.1,DNS:localhost,DNS:openbao-host")
```

```hcl title="/data/openbao/config/config.hcl"
storage "raft" {
  path    = "/openbao/data"
  node_id = "openbao-1"
}
listener "tcp" {
  address         = "0.0.0.0:8200"
  cluster_address = "0.0.0.0:8201"
  tls_disable     = 0
  tls_cert_file   = "/openbao/tls/server-cert.pem"
  tls_key_file    = "/openbao/tls/server-key.pem"
}
api_addr      = "https://127.0.0.1:8200"
cluster_addr  = "https://127.0.0.1:8201"
disable_mlock = true
ui            = false
```

Démarrez le conteneur avec les répertoires de données, de configuration et TLS montés. Ces montages liés (bind mounts) doivent être accessibles en écriture par le processus du conteneur :

```bash
chmod -R a+rX /data/openbao/tls
chmod 777 /data/openbao/data
docker run -d --name openbao --restart unless-stopped \
  -p 127.0.0.1:8200:8200 \
  -v /data/openbao/data:/openbao/data \
  -v /data/openbao/config:/openbao/config \
  -v /data/openbao/tls:/openbao/tls \
  openbao/openbao:2.7.2 server
```

Initialisez avec une seule part de clé et descellez OpenBao. Conservez en sécurité la clé de descellement et le jeton racine — ils ne sont affichés qu’une seule fois :

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  openbao bao operator init -key-shares=1 -key-threshold=1 -format=json
```

Après chaque redémarrage du conteneur, descellez-le à nouveau :

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  openbao bao operator unseal <unseal-key>
```

## 2. Activer les moteurs de secrets et créer un jeton à portée limitée

RustFS a besoin de deux moteurs : Transit pour les opérations sur les clés, et KV v2 pour les métadonnées de clés qu’il maintient. Créez des montages dédiés :

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao secrets enable -path=rustfs-transit transit
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao secrets enable -path=rustfs-meta -version=2 kv
```

Écrivez une politique accordant exactement ce dont le client KMS de RustFS a besoin — la gestion des clés Transit, y compris LIST (la sonde de démarrage en dépend), les opérations cryptographiques, ainsi que les chemins data et metadata KV v2 pour le préfixe configuré :

```hcl title="rustfs-kms.hcl"
path "rustfs-transit/keys" {
  capabilities = ["list"]
}
path "rustfs-transit/keys/*" {
  capabilities = ["create", "read", "update", "delete", "list"]
}
path "rustfs-transit/encrypt/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/decrypt/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/rewrap/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/keys/*/rotate" {
  capabilities = ["update"]
}
path "rustfs-transit/keys/*/config" {
  capabilities = ["read", "update"]
}
path "rustfs-meta/data/rustfs/kms/keys/*" {
  capabilities = ["create", "update", "read"]
}
path "rustfs-meta/metadata/rustfs/kms/keys/*" {
  capabilities = ["read", "list", "delete"]
}
```

Chargez la politique et émettez un jeton orphelin :

```bash
docker cp rustfs-kms.hcl openbao:/tmp/rustfs-kms.hcl
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao policy write rustfs-kms /tmp/rustfs-kms.hcl
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao token create -policy=rustfs-kms -orphan -format=json
```

Stockez le jeton sur l’hôte RustFS. Le fichier doit disposer de permissions réservées au propriétaire et appartenir au compte de service `rustfs` — RustFS refuse les droits de lecture pour le groupe et les autres utilisateurs :

```bash
install -d -m 0755 -o rustfs -g rustfs /data/rustfs/kms
install -m 0600 -o rustfs -g rustfs /dev/null /data/rustfs/kms/openbao-token
# write the token into /data/rustfs/kms/openbao-token
cp /data/openbao/tls/ca.pem /data/rustfs/kms/openbao-ca.pem
```

## 3. Configurer RustFS

Ajoutez les réglages KMS au fichier d’environnement RustFS et redémarrez :

```ini title="/etc/default/rustfs"
RUSTFS_KMS_ENABLE=true
RUSTFS_KMS_BACKEND=vault-transit
RUSTFS_KMS_VAULT_ADDRESS=https://127.0.0.1:8200
RUSTFS_KMS_VAULT_MOUNT_PATH=rustfs-transit
RUSTFS_KMS_VAULT_TOKEN_FILE=/data/rustfs/kms/openbao-token
RUSTFS_KMS_VAULT_TRANSIT_METADATA_KV_MOUNT=rustfs-meta
RUSTFS_KMS_VAULT_TRANSIT_METADATA_PREFIX=rustfs/kms/keys
RUSTFS_KMS_VAULT_CA_CERT=/data/rustfs/kms/openbao-ca.pem
```

```bash
sudo systemctl restart rustfs
```

Si la validation du backend échoue, RustFS refuse de démarrer et indique le problème exact dans le journal — voir [Dépannage](#dépannage). Une fois le serveur démarré, consultez l’état KMS dans la Console sous **SSE Settings** (paramètres SSE), ou via l’API d’administration :

```bash
curl -s http://localhost:9000/rustfs/admin/v3/kms/service-status
```

La réponse indique `"backend_type":"VaultTransit"` avec `"healthy":true`, l’adresse configurée, le chemin de montage et l’utilisation éventuelle d’une autorité de certification personnalisée.

## 4. Créer une clé et sélectionner la clé par défaut

La Console expose le cycle de vie KMS complet sous **SSE Settings** : vue d’état, gestion des clés (création, suppression en deux temps), configuration du backend et balayages de rechiffrement des objets existants.

Créez une clé dans **KMS Keys Management** (gestion des clés KMS) — RustFS crée conjointement la clé Transit correspondante dans OpenBao et son enregistrement de métadonnées dans le montage KV v2. Définissez ensuite **Default SSE Key** (clé SSE par défaut) dans la Console ou via les variables d’environnement :

```ini title="/etc/default/rustfs"
RUSTFS_KMS_DEFAULT_KEY_ID=rustfs-e2e-key
```

Redémarrez RustFS après avoir changé la clé par défaut. Une clé créée directement dans OpenBao sans passer par RustFS laisse l’enregistrement de métadonnées KV v2 manquant — créez les clés depuis RustFS.

![Page SSE Settings de la Console RustFS affichant le backend VaultTransit, la liste des clés et la configuration KMS](./images/rustfs-kms-console.png)

## 5. Vérifier le SSE-KMS de bout en bout

Définissez la valeur par défaut du compartiment (bucket) ou transmettez la clé à chaque écriture. La réponse de chargement renvoie l’algorithme de chiffrement et l’ID de clé, et le téléchargement restitue les octets d’origine :

```bash
aws s3api put-object \
  --endpoint-url http://localhost:9000 \
  --bucket my-bucket --key docs/e2e-check.txt \
  --body ./e2e-check.txt \
  --server-side-encryption aws:kms \
  --ssekms-key-id rustfs-e2e-key
```

```json
{
    "ETag": "\"57a02aed...\"",
    "ServerSideEncryption": "aws:kms",
    "SSEKMSKeyId": "rustfs-e2e-key"
}
```

```bash
aws s3api get-object \
  --endpoint-url http://localhost:9000 \
  --bucket my-bucket --key docs/e2e-check.txt ./e2e-check-back.txt
```

## Résultats de validation

Les vérifications suivantes ont été exécutées sur un déploiement OpenBao 2.7.2 réel et doivent réussir sur tout environnement sain :

| Vérification | Résultat attendu |
| --- | --- |
| SSE-KMS PUT/GET avec l’ID de clé | La réponse renvoie `aws:kms` et l’ID de clé ; les octets téléchargés correspondent |
| GET par plage sur un objet chiffré | La plage d’octets est restituée correctement |
| Redémarrage de RustFS | Les métadonnées des clés se rétablissent depuis KV v2 ; les objets chiffrés restent lisibles |
| Redémarrage d’OpenBao (scellé) | Les lectures chiffrées échouent avec `ServiceUnavailable` — aucun repli en clair ; après le descellement, les lectures se rétablissent automatiquement dans l’intervalle de sonde |
| Rotation de la clé Transit | `latest_version` augmente avec les versions antérieures conservées ; les objets enveloppés avant la rotation restent lisibles |
| Texte chiffré altéré sur le stockage | Les lectures échouent et la suppression est refusée ; aucun repli en clair |
| Contexte de chiffrement erroné | Le déchiffrement Transit échoue avec une erreur d’authentification de message |

Note sur la disposition du stockage : les petits objets rangent leurs octets chiffrés en mode inline dans le fichier `xl.meta` de chaque disque — une recherche grep du texte chiffré dans le répertoire de l’objet reste donc vide alors que les données s’y trouvent.

## Dépannage

### Le démarrage échoue avec `Vault Transit requires HTTPS outside explicit development mode`

L’adresse du KMS n’est pas en HTTPS. Configurez TLS sur OpenBao et faites confiance à son autorité de certification via `RUSTFS_KMS_VAULT_CA_CERT`. La dérogation `RUSTFS_KMS_ALLOW_INSECURE_DEV_DEFAULTS=true` est réservée au développement.

### Le démarrage échoue avec `Vault token file ... has insecure permissions 0o644`

Le fichier de jeton doit avoir les permissions `0600`, sans droits de lecture pour le groupe ni les autres utilisateurs, et appartenir au compte de service RustFS :

```bash
chown rustfs:rustfs /data/rustfs/kms/openbao-token
chmod 600 /data/rustfs/kms/openbao-token
```

### Les lectures échouent avec `ServiceUnavailable` tant qu’OpenBao est scellé

Comportement attendu : les lectures chiffrées exigent le KMS externe. Descellez OpenBao ; RustFS se rétablit automatiquement à sa prochaine sonde KMS — les écritures et les lectures reprennent sans redémarrer RustFS.

### Le moteur Transit d’OpenBao déchiffre avec un mauvais paramètre `context`

Pour les clés non dérivées, le moteur Transit ignore `context` et lie le contexte de chiffrement S3 comme `associated_data`. Un `associated_data` erroné échoue avec `cipher: message authentication failed`. Si vous testez la liaison manuellement via `bao`, transmettez `associated_data`, et non `context`.

### Un objet chiffré altéré ne peut être ni lu ni supprimé

Les deux chemins échouent par conception — la suppression vérifie aussi les métadonnées stockées. Retirez les répertoires de l’objet sur chaque disque pendant que RustFS est arrêté, puis redémarrez.

## Notes de production

Le déploiement OpenBao mono-nœud ci-dessus laisse le descellement manuel et le stockage local. En production : exécutez OpenBao en cluster avec réplication de stockage intégrée ou un mécanisme de descellement automatique (auto-unseal), protégez les identifiants de descellement et la sauvegarde des données Raft indépendamment des sauvegardes RustFS, et figez la version d’OpenBao — validez le client vaultrs contre chaque mise à niveau d’OpenBao avant de la déployer.

## Étapes suivantes

- Consultez la vue d’ensemble des backends et le chiffrement par défaut des compartiments dans [SSE-KMS](./kms.md).
- Lisez les [notes de compatibilité S3](/fr/administration/protocols/s3) avant d’adopter d’autres fonctions SSE.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/fr/security-compliance/iam/access-token).
