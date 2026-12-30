#!/usr/bin/env bash
# AI-NEGOCE - PostgreSQL backup (audit OPS-02).
#
# NEVER EXECUTED against PostgreSQL on the authoring workstation (no pg_dump and no Docker
# there, 2026-12-30). Only the control flow and the GnuPG steps were exercised, with
# stand-ins for pg_dump and pg_restore. Run the restore drill of
# docs/BACKUP_RESTORE.md before relying on it.
#
# Usage (inside the stack):
#   docker compose --profile ops run --rm dbtools /deploy/backup.sh
#
# Connection: the standard libpq variables PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE
# (owner role: the dump must read every organization, which the application role cannot).
#
# BACKUP_DIR                 destination directory (default /backups)
# BACKUP_ENCRYPTION          recipient | passphrase | none   - required, no default: writing
#                            an unencrypted dump of every organization is an explicit choice
# BACKUP_GPG_RECIPIENT_FILE  recipient mode: file holding the OpenPGP PUBLIC key. The private
#                            key is not needed here and should not be on this host.
# BACKUP_PASSPHRASE_FILE     passphrase mode: file holding the passphrase (AES-256)
#
# Output: <BACKUP_DIR>/<database>_<UTC timestamp>.dump[.gpg] and its .sha256 companion.
# pg_dump does not save roles: restore.sh recreates the NOLOGIN role ai_negoce_app, and the
# `migrate` service recreates the login role.
set -euo pipefail
umask 077

fail() { echo "backup: $*" >&2; exit 1; }

: "${PGDATABASE:?PGDATABASE is required}"
BACKUP_DIR=${BACKUP_DIR:-/backups}
MODE=${BACKUP_ENCRYPTION:-}

case "$MODE" in
  recipient)
    [ -n "${BACKUP_GPG_RECIPIENT_FILE:-}" ] && [ -r "$BACKUP_GPG_RECIPIENT_FILE" ] \
      || fail "BACKUP_ENCRYPTION=recipient needs a readable BACKUP_GPG_RECIPIENT_FILE (public key)" ;;
  passphrase)
    [ -n "${BACKUP_PASSPHRASE_FILE:-}" ] && [ -s "$BACKUP_PASSPHRASE_FILE" ] \
      || fail "BACKUP_ENCRYPTION=passphrase needs a non-empty BACKUP_PASSPHRASE_FILE" ;;
  none) ;;
  *) fail "BACKUP_ENCRYPTION must be recipient, passphrase or none (no default)" ;;
esac

command -v pg_dump >/dev/null 2>&1 || fail "pg_dump not found"
command -v pg_restore >/dev/null 2>&1 || fail "pg_restore not found"
command -v sha256sum >/dev/null 2>&1 || fail "sha256sum not found"
if [ "$MODE" != none ]; then
  command -v gpg >/dev/null 2>&1 \
    || fail "gpg not found in this image: use an image that ships GnuPG, or BACKUP_ENCRYPTION=none with encryption done elsewhere"
fi
[ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] || fail "BACKUP_DIR $BACKUP_DIR is not a writable directory"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
name="${PGDATABASE}_${stamp}.dump"
[ "$MODE" = none ] || name="$name.gpg"
final="$BACKUP_DIR/$name"
partial="$BACKUP_DIR/.partial-$name"
[ ! -e "$final" ] || fail "$final already exists"

gnupg_home=""
cleanup() {
  rm -f "$partial"
  [ -z "$gnupg_home" ] || { gpgconf --homedir "$gnupg_home" --kill gpg-agent > /dev/null 2>&1 || true; rm -rf "$gnupg_home"; }
}
trap cleanup EXIT

dump() { pg_dump --format=custom --no-password --dbname="$PGDATABASE"; }

SECONDS=0
case "$MODE" in
  none)
    dump > "$partial"
    pg_restore --list "$partial" > /dev/null || fail "the archive just written cannot be listed by pg_restore"
    ;;
  recipient)
    gnupg_home=$(mktemp -d)
    # --recipient-file encrypts to the key in the file without importing or trusting anything.
    dump | gpg --homedir "$gnupg_home" --batch --yes --no-options --trust-model always \
      --recipient-file "$BACKUP_GPG_RECIPIENT_FILE" --encrypt --output "$partial"
    # The private key is absent on purpose: the content cannot be re-read here.
    ;;
  passphrase)
    gnupg_home=$(mktemp -d)
    dump | gpg --homedir "$gnupg_home" --batch --yes --no-options --pinentry-mode loopback \
      --passphrase-file "$BACKUP_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 --output "$partial"
    gpg --homedir "$gnupg_home" --batch --quiet --no-options --pinentry-mode loopback \
      --passphrase-file "$BACKUP_PASSPHRASE_FILE" --decrypt "$partial" | pg_restore --list > /dev/null \
      || fail "the encrypted archive just written cannot be decrypted and listed"
    ;;
esac

[ -s "$partial" ] || fail "empty archive"
mv "$partial" "$final"
( cd "$BACKUP_DIR" && sha256sum "$name" > "$name.sha256" )

size=$(wc -c < "$final" | tr -d ' ')
echo "backup: $final written (${size} bytes, encryption: $MODE, ${SECONDS}s)"
[ "$MODE" != none ] || echo "backup: WARNING - this archive is NOT encrypted" >&2
[ "$MODE" != recipient ] || echo "backup: not re-read here (no private key): only a restore proves it"
