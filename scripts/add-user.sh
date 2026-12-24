#!/bin/sh
# Adds one person (a supervisor or floor-staff login) to a running app, without opening the browser.
#
#   APP_URL=https://apps.example.com sh scripts/add-user.sh <username> <supervisor|floor> [all|<app id>,<app id>]
#
#   username  letters, numbers, dots, dashes, underscores
#   role      supervisor (can be allowed to edit, add records, press buttons) or floor (the more limited role)
#   apps      "all" (default) or a comma-separated list of app ids, e.g. 2,5   (ids are in the address bar: /app/2)
#
# It asks for the ADMIN password and the NEW person's password (typed, never shown, never put on the command line or in your
# shell history). Set ADMIN_PASSWORD in the environment to skip the admin prompt, e.g. from a password manager's CLI.
# Passwords are at least 4 characters; use 12 or more. The same thing can be done in the app: Settings -> People.
set -e
USERNAME="$1"; ROLE="$2"; APPS="${3:-all}"
URL="${APP_URL:-}"
[ -n "$USERNAME" ] && [ -n "$ROLE" ] || { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
[ -n "$URL" ] || { echo "Set APP_URL first, e.g. APP_URL=https://apps.example.com" >&2; exit 2; }
case "$ROLE" in supervisor|floor) ;; *) echo "Role must be supervisor or floor." >&2; exit 2;; esac
case "$USERNAME" in *[!A-Za-z0-9._-]*) echo "Username may only contain letters, numbers, . - _" >&2; exit 2;; esac
URL="${URL%/}"

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
ask() { printf '%s' "$1" >&2; stty -echo 2>/dev/null || true; IFS= read -r REPLY; stty echo 2>/dev/null || true; printf '\n' >&2; }

if [ -z "$ADMIN_PASSWORD" ]; then ask "Admin password: "; ADMIN_PASSWORD="$REPLY"; fi
ask "New password for $USERNAME: "; P1="$REPLY"
ask "Type it again: "; P2="$REPLY"
[ "$P1" = "$P2" ] || { echo "The two passwords differ. Nothing was changed." >&2; exit 1; }
[ ${#P1} -ge 12 ] || echo "Note: that password is shorter than 12 characters. A longer one is safer." >&2

JAR=$(mktemp); trap 'rm -f "$JAR"' EXIT
code=$(curl -s -o /dev/null -w '%{http_code}' -c "$JAR" -X POST "$URL/api/login" -H 'content-type: application/json' -d "{\"password\":\"$(json_escape "$ADMIN_PASSWORD")\"}")
[ "$code" != "403" ] || { echo "This app signs people in with Google. Add people in the app: Settings -> People." >&2; exit 1; }
[ "$code" = "200" ] || { echo "Admin sign-in failed (HTTP $code). Check APP_URL and the admin password." >&2; exit 1; }

if [ "$APPS" = "all" ]; then APPS_JSON='"all"'; else
  case "$APPS" in *[!0-9,]*|'') echo "apps must be \"all\" or numbers like 2,5" >&2; exit 2;; esac
  APPS_JSON="[$APPS]"
fi
out=$(curl -s -w '\n%{http_code}' -b "$JAR" -X POST "$URL/api/users" -H 'content-type: application/json' \
  -d "{\"username\":\"$(json_escape "$USERNAME")\",\"password\":\"$(json_escape "$P1")\",\"role\":\"$ROLE\",\"apps\":$APPS_JSON}")
status=$(printf '%s' "$out" | tail -n1); body=$(printf '%s' "$out" | sed '$d')
if [ "$status" = "200" ]; then echo "Added $USERNAME ($ROLE, apps: $APPS)."; else echo "Could not add $USERNAME (HTTP $status): $body" >&2; exit 1; fi
