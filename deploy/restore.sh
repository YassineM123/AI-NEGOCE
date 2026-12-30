#!/usr/bin/env bash
# AI-NEGOCE - PostgreSQL restore (audit OPS-02).
#
# NEVER EXECUTED against PostgreSQL on the authoring workstation (no psql, no pg_restore and
# no Docker there, 2026-12-30). Only the control flow and the GnuPG steps were exercised,
# with stand-ins for psql, createdb and pg_restore. The first real run is the restore drill
# of docs/BACKUP_RESTORE.md.
#
# Usage (inside the stack):
#   docker compose --profile ops run --rm -e RESTORE_DATABASE=ai_negoce_restore \
#     dbtools /deploy/restore.sh /backups/<file>.dump[.gpg]
#   ... /deploy/restore.sh --overwrite-non-empty /backups/<file>
#
# Non-destructive by default:
#   - the target is RESTORE_DATABASE, which is required and never defaults to PGDATABASE;
#   - a missing target database is created; an existing EMPTY one is filled;
#   - an existing database that already holds objects is refused (exit 3) unless
#     --overwrite-non-empty is given, in which case the objects of the archive are dropped
#     and recreated (pg_restore --clean --if-exists) in one transaction;
#   - no database is ever dropped by this script.
#
# Connection: PGHOST, PGPORT, PGUSER, PGPASSWORD (owner role).
# RESTORE_DATABASE              target database (lowercase letters, digits, underscores)
# RESTORE_MAINTENANCE_DATABASE  database used to create the target (default postgres)
# For a .gpg archive, one of:
#   BACKUP_PASSPHRASE_FILE         passphrase mode
#   BACKUP_GPG_PRIVATE_KEY_FILE    recipient mode: the private key, brought here for the
#                                  restore only (BACKUP_GPG_KEY_PASSPHRASE_FILE if protected)
set -euo pipefail
umask 077

fail() { echo "restore: $*" >&2; exit 1; }

overwrite=0
archive=""
for arg in "$@"; do
  case "$arg" in
    --overwrite-non-empty) overwrite=1 ;;
    -*) fail "unknown option $arg" ;;
    *) [ -z "$archive" ] || fail "one archive at a time"; archive=$arg ;;
  esac
done
[ -n "$archive" ] || fail "usage: restore.sh [--overwrite-non-empty] <archive.dump[.gpg]>"
[ -f "$archive" ] && [ -r "$archive" ] || fail "archive $archive not found or not readable"

target=${RESTORE_DATABASE:-}
[ -n "$target" ] || fail "RESTORE_DATABASE is required (it never defaults to the live database)"
[[ "$target" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || fail "RESTORE_DATABASE: lowercase letters, digits and underscores only"
maintenance=${RESTORE_MAINTENANCE_DATABASE:-postgres}

for tool in psql pg_restore createdb sha256sum; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool not found"
done

encrypted=0
case "$archive" in *.gpg) encrypted=1 ;; esac
gnupg_home=""
cleanup() {
  [ -z "$gnupg_home" ] || { gpgconf --homedir "$gnupg_home" --kill gpg-agent > /dev/null 2>&1 || true; rm -rf "$gnupg_home"; }
}
trap cleanup EXIT

gpg_args=()
if [ "$encrypted" = 1 ]; then
  command -v gpg >/dev/null 2>&1 || fail "gpg not found in this image"
  gnupg_home=$(mktemp -d)
  gpg_args=(--homedir "$gnupg_home" --batch --quiet --no-options --pinentry-mode loopback)
  if [ -n "${BACKUP_PASSPHRASE_FILE:-}" ]; then
    [ -s "$BACKUP_PASSPHRASE_FILE" ] || fail "BACKUP_PASSPHRASE_FILE is empty or missing"
    gpg_args+=(--passphrase-file "$BACKUP_PASSPHRASE_FILE")
  elif [ -n "${BACKUP_GPG_PRIVATE_KEY_FILE:-}" ]; then
    [ -r "$BACKUP_GPG_PRIVATE_KEY_FILE" ] || fail "BACKUP_GPG_PRIVATE_KEY_FILE is not readable"
    if [ -n "${BACKUP_GPG_KEY_PASSPHRASE_FILE:-}" ]; then
      [ -s "$BACKUP_GPG_KEY_PASSPHRASE_FILE" ] || fail "BACKUP_GPG_KEY_PASSPHRASE_FILE is empty or missing"
      gpg_args+=(--passphrase-file "$BACKUP_GPG_KEY_PASSPHRASE_FILE")
    fi
    gpg "${gpg_args[@]}" --import "$BACKUP_GPG_PRIVATE_KEY_FILE" \
      || fail "the private key could not be imported"
  else
    fail "encrypted archive: set BACKUP_PASSPHRASE_FILE or BACKUP_GPG_PRIVATE_KEY_FILE"
  fi
fi

# Integrity of the file as written by backup.sh, when its companion is present.
if [ -f "$archive.sha256" ]; then
  ( cd "$(dirname "$archive")" && sha256sum -c "$(basename "$archive").sha256" > /dev/null ) \
    || fail "checksum mismatch for $archive"
  echo "restore: checksum verified"
else
  echo "restore: no $archive.sha256 companion, integrity not verified" >&2
fi

sql() { psql --no-password --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align --dbname="$1" --command="$2"; }

exists=$(sql "$maintenance" "SELECT count(*) FROM pg_database WHERE datname = '$target'")
if [ "$exists" = 0 ]; then
  createdb --no-password --maintenance-db="$maintenance" "$target"
  echo "restore: database $target created"
  objects=0
else
  objects=$(sql "$target" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' AND c.relkind IN ('r','p','v','m','S','f')")
fi
[[ "$objects" =~ ^[0-9]+$ ]] || fail "could not count the objects of $target"

restore_args=(--no-password --dbname="$target" --exit-on-error --single-transaction)
if [ "$objects" != 0 ]; then
  if [ "$overwrite" != 1 ]; then
    echo "restore: $target already holds $objects object(s); nothing was changed." >&2
    echo "restore: choose another RESTORE_DATABASE, or pass --overwrite-non-empty to replace the objects of the archive." >&2
    exit 3
  fi
  echo "restore: --overwrite-non-empty: objects of the archive will be dropped and recreated in $target" >&2
  restore_args+=(--clean --if-exists)
fi

# pg_dump does not save roles, and the archive grants privileges to ai_negoce_app
# (migrations 002 to 009): same idempotent statement as migration 002.
sql "$maintenance" "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_negoce_app') THEN CREATE ROLE ai_negoce_app NOLOGIN; END IF; END \$\$" > /dev/null

SECONDS=0
if [ "$encrypted" = 1 ]; then
  gpg "${gpg_args[@]}" --decrypt "$archive" | pg_restore "${restore_args[@]}"
else
  pg_restore "${restore_args[@]}" "$archive"
fi
elapsed=$SECONDS

# Facts the operator compares with the source database (docs/BACKUP_RESTORE.md).
tables=$(sql "$target" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p')")
forced=$(sql "$target" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relrowsecurity AND c.relforcerowsecurity")
migration=$(sql "$target" "SELECT coalesce(max(version), 'none') FROM schema_migrations")
organizations=$(sql "$target" "SELECT count(*) FROM organizations")
echo "restore: $target restored in ${elapsed}s"
echo "restore: tables=$tables tables_with_forced_rls=$forced last_migration=$migration organizations=$organizations"
echo "restore: the login role is not part of the archive: run the migrate service against $target before pointing the API at it"
