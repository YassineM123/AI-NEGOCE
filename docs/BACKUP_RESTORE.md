# Sauvegarde et restauration de PostgreSQL

> **État au 30 décembre 2026 — scripts écrits, jamais exécutés contre PostgreSQL.**
> Le poste de rédaction n'a ni Docker, ni `pg_dump`, ni `psql`, ni `pg_restore`. Ce qui a été exécuté : l'analyse syntaxique des deux scripts (`bash -n`) et leur déroulé complet avec des **substituts** de `pg_dump`, `pg_restore`, `psql` et `createdb`, et le vrai GnuPG 2.4.9 (chiffrement puis déchiffrement dans les deux modes, clé privée protégée ou non, mauvaise phrase secrète, mauvaise clé, archive altérée, base cible non vide). Ce qui n'a **pas** été exécuté : toute commande PostgreSQL réelle, le service `dbtools`, la présence de `gpg` dans l'image `postgres:17`.
> La première exécution réelle est l'étape « Backup, restore into a new database » du job CI `container-smoke`. Tant qu'elle n'a pas réussi, **aucune sauvegarde produite par ces scripts ne doit être considérée comme restaurable**.
> Constat d'origine : OPS-02 dans [`audit/AUDIT_COMPLET_2026-12-30.md`](audit/AUDIT_COMPLET_2026-12-30.md). Restent hors de ce document : supervision, alertes, métriques, planification automatique et copie hors site.

## Ce que les scripts font

| Script | Rôle |
|---|---|
| `deploy/backup.sh` | `pg_dump --format=custom` de la base, nom horodaté en UTC (`<base>_AAAAMMJJTHHMMSSZ.dump`), chiffrement GnuPG au fil de l'eau, fichier `.sha256` d'accompagnement. Écrit d'abord un fichier `.partial-…`, renommé seulement si tout a réussi |
| `deploy/restore.sh` | Vérifie la somme de contrôle, déchiffre, restaure dans la base nommée par `RESTORE_DATABASE` en une transaction, affiche la durée et quatre compteurs de contrôle |

Ce que la sauvegarde **ne contient pas** :

- **Les rôles PostgreSQL** (`pg_dump` ne les enregistre pas). `restore.sh` recrée `ai_negoce_app` (`NOLOGIN`) s'il manque ; le rôle de connexion `ai_negoce_login` est recréé par le service `migrate`.
- **Les fichiers déposés** (volume `uploads`) : aucune sauvegarde n'est prévue pour eux.
- **Les certificats du proxy** (volume `caddy_data`) : régénérés par Caddy.
- **Le fichier `.env`** et les clés de chiffrement : à conserver séparément.

## Chiffrement

`BACKUP_ENCRYPTION` est obligatoire et n'a pas de valeur par défaut : écrire en clair une archive qui contient toutes les organisations doit être un choix explicite.

| Valeur | Mécanisme | Ce qu'il faut sur le serveur | Pour restaurer |
|---|---|---|---|
| `recipient` (recommandé) | OpenPGP asymétrique : `gpg --recipient-file` | Seulement la **clé publique** (`BACKUP_GPG_RECIPIENT_FILE`). Un serveur compromis ne peut pas lire ses propres sauvegardes | La clé privée, apportée pour l'occasion (`BACKUP_GPG_PRIVATE_KEY_FILE`, et `BACKUP_GPG_KEY_PASSPHRASE_FILE` si elle est protégée) |
| `passphrase` | OpenPGP symétrique, AES-256 | Un fichier de phrase secrète (`BACKUP_PASSPHRASE_FILE`) : qui lit ce fichier lit les sauvegardes | Le même fichier |
| `none` | Aucun ; un avertissement est écrit | — | — |

En mode `recipient`, `backup.sh` ne peut pas relire l'archive qu'il vient d'écrire (il n'a pas la clé privée) : **seule une restauration prouve qu'elle est lisible**. En mode `passphrase` et en mode `none`, le script relit l'archive avec `pg_restore --list` avant de la valider.

Les fichiers de clés sont lus dans le répertoire monté en lecture seule sous `/keys` (`BACKUP_KEYS_DIR` sur l'hôte, `var/backup-keys` par défaut). Les archives sont écrites sous `/backups` (`BACKUP_HOST_DIR`, `var/backups` par défaut). `var/` est ignoré par Git et exclu des images.

**Outil de chiffrement.** Le service `dbtools` utilise l'image `postgres:17` (variante Debian), dont on attend qu'elle fournisse GnuPG ; cela n'a pas été vérifié sur ce poste. `backup.sh` s'arrête avec un message explicite si `gpg` est absent, sans produire d'archive. Vérification à faire une fois :

```bash
docker compose --profile ops run --rm dbtools -c "gpg --version"
```

## Sauvegarder

```bash
# une fois : déposer la clé publique du destinataire
mkdir -p var/backups var/backup-keys
cp <cle-publique.asc> var/backup-keys/backup-public.asc

docker compose --profile ops run --rm \
  -e BACKUP_ENCRYPTION=recipient \
  -e BACKUP_GPG_RECIPIENT_FILE=/keys/backup-public.asc \
  dbtools /deploy/backup.sh
```

Les deux variables peuvent aussi être placées dans `.env`. Sortie attendue : une ligne `backup: /backups/ai_negoce_<horodatage>.dump.gpg written (… bytes, encryption: recipient, …s)`.

Planification quotidienne : une entrée `cron` de l'hôte qui lance cette commande. **Non fournie.** La durée de conservation, la copie vers un stockage hors du serveur et l'alerte en cas d'échec restent à décider et à mettre en place ; sans copie hors site, la perte du serveur emporte les sauvegardes.

## Restaurer

`restore.sh` est non destructif par défaut :

- la cible est `RESTORE_DATABASE`, obligatoire, **jamais** la base en service par défaut ;
- une base absente est créée ; une base existante et vide est remplie ;
- une base existante qui contient déjà des objets est **refusée** (code de sortie 3, rien n'est modifié), sauf avec l'option `--overwrite-non-empty`, qui supprime puis recrée les objets de l'archive dans une seule transaction ;
- le script ne supprime jamais une base.

```bash
docker compose --profile ops run --rm \
  -e RESTORE_DATABASE=ai_negoce_restore \
  -e BACKUP_GPG_PRIVATE_KEY_FILE=/keys/backup-private.asc \
  dbtools /deploy/restore.sh /backups/<fichier>.dump.gpg
```

Sortie attendue : `restore: checksum verified`, puis `restore: ai_negoce_restore restored in <n>s` et une ligne `tables=… tables_with_forced_rls=… last_migration=… organizations=…`.

## Exercice de restauration

À faire une première fois avant toute mise en service, puis chaque mois, et après toute migration. L'exercice ne touche pas la base en service. **Jamais réalisé à ce jour.**

1. **Sauvegarder** (section précédente). Noter l'heure.
2. **Relever l'état de la source** :

   ```bash
   docker compose exec -T postgres psql -U ai_negoce -d ai_negoce -At -c \
     "SELECT (SELECT count(*) FROM schema_migrations), (SELECT max(version) FROM schema_migrations), (SELECT count(*) FROM organizations), (SELECT count(*) FROM documents), (SELECT count(*) FROM audit_logs)"
   ```

3. **Apporter la clé privée** dans `var/backup-keys/` (mode `recipient`), puis **restaurer dans une base neuve**, par exemple `ai_negoce_restore_AAAAMMJJ`. Noter la durée affichée par le script.
4. **Comparer** : relancer la requête de l'étape 2 sur la base restaurée (`-d ai_negoce_restore_AAAAMMJJ`). Les cinq valeurs doivent être identiques à celles relevées à l'étape 2, à l'activité près entre la sauvegarde et le relevé. Vérifier aussi que la ligne finale du script indique un nombre non nul de `tables_with_forced_rls`.
5. **Vérifier le refus d'écrasement** : relancer la même restauration sur la même base ; le script doit s'arrêter avec le code 3.
6. **Vérifier que l'application démarre sur la base restaurée** (facultatif mais seul test complet) : lancer le service `migrate` puis l'API avec `DATABASE_URL` pointant sur la base restaurée, sur un hôte d'essai, et interroger `/healthz`.
7. **Nettoyer** : retirer la clé privée du serveur ; supprimer la base d'exercice (`DROP DATABASE`, action manuelle et délibérée).
8. **Consigner** : date, taille de l'archive, durée de restauration, écarts constatés. L'audit demande une « restauration complète en moins d'une durée fixée » : cette durée cible n'est pas fixée ; elle est à décider avec le propriétaire une fois la première mesure obtenue.

## Reprise après perte du serveur

Non exercée. Ordre prévu : installer la pile sur un nouvel hôte avec le même `.env` ; démarrer `postgres` seul (`docker compose up -d postgres`) ; restaurer avec `RESTORE_DATABASE=ai_negoce` — la base, créée vide par l'image, est acceptée sans option ; démarrer le reste (`docker compose up -d`), le service `migrate` appliquant les migrations manquantes et recréant le rôle de connexion.

## Limites connues

- Archive lue depuis l'entrée standard lorsqu'elle est chiffrée : `pg_restore` ne peut pas paralléliser (`--jobs`). Acceptable pour une petite base, à revoir si la durée de restauration devient un problème.
- Les fichiers écrits dans `var/backups` appartiennent à `root` (le conteneur `dbtools` s'exécute sous ce compte).
- La sauvegarde est logique (`pg_dump`) : pas de restauration à un instant donné. Les écritures postérieures à la dernière sauvegarde sont perdues.
- Aucune vérification automatique qu'une sauvegarde a bien eu lieu chaque jour.
