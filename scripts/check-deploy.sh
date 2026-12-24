#!/bin/sh
# Checks a deployed copy from the outside and says PASS / WARN / FAIL for the things that matter.
#
#   APP_URL=https://apps.example.com sh scripts/check-deploy.sh
#
# Optional: ADMIN_PASSWORD=... also checks that the admin sign-in works. Nothing is changed on the server.
URL="${APP_URL:-}"; URL="${URL%/}"
[ -n "$URL" ] || { echo "Set APP_URL first, e.g. APP_URL=https://apps.example.com" >&2; exit 2; }
FAILS=0
pass() { echo "PASS  $1"; }
warn() { echo "WARN  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
get() { curl -s -m 10 -o /dev/null -w '%{http_code}' "$@" 2>/dev/null; }

case "$URL" in
  https://*) pass "uses HTTPS" ;;
  *) warn "not HTTPS: fine on the server itself, but people must reach it over HTTPS (cookies are only Secure over HTTPS)" ;;
esac

[ "$(get "$URL/readyz")" = "200" ] && pass "/readyz answers (the app is up)" || fail "/readyz does not answer 200: the app is down, unhealthy or the address/proxy is wrong"

HDR=$(curl -s -m 10 -D - -o /dev/null "$URL/" 2>/dev/null | tr -d '\r')
echo "$HDR" | grep -qi '^x-frame-options: *deny' && pass "security headers present" || fail "security headers missing (is this really the app, and not a proxy error page?)"
case "$URL" in https://*) echo "$HDR" | grep -qi '^strict-transport-security' && pass "HSTS sent over HTTPS" || warn "no Strict-Transport-Security header: check TRUST_PROXY=1 and that the proxy sends X-Forwarded-Proto" ;; esac

c=$(get "$URL/api/apps")
case "$c" in
  401) pass "login is required (anonymous /api/apps is refused)" ;;
  200) fail "LOGIN IS OFF: anonymous callers can read /api/apps. Set EDITOR_PASSWORD in .env.local and restart" ;;
  *) warn "anonymous /api/apps answered $c (expected 401)" ;;
esac
c=$(get "$URL/nocodb/api/v2/meta/bases")
[ "$c" = "401" ] && pass "the data proxy needs a login" || warn "anonymous data proxy answered $c (expected 401)"
c=$(get "$URL/api/live?w=x%7Cy")
[ "$c" = "401" ] && pass "live updates endpoint exists and needs a login" || warn "/api/live answered $c without a login (expected 401): is the proxy forwarding /api/live?"
c=$(get -X POST "$URL/api/apps" -H 'origin: https://evil.example' -H 'content-type: application/json' -d '{}')
case "$c" in 401|403) pass "cross-site writes are refused" ;; *) warn "a cross-site write answered $c (expected 401/403)" ;; esac

if [ -n "$ADMIN_PASSWORD" ]; then
  esc=$(printf '%s' "$ADMIN_PASSWORD" | sed 's/\\/\\\\/g; s/"/\\"/g')
  c=$(get -X POST "$URL/api/login" -H 'content-type: application/json' -d "{\"password\":\"$esc\"}")
  if [ "$c" = "403" ]; then pass "sign-in is with Google (password sign-in is switched off)"; else [ "$c" = "200" ] && pass "admin sign-in works" || fail "admin sign-in failed (HTTP $c): wrong password, or EDITOR_PASSWORD in .env.local was changed without restarting the container"; fi
fi

echo
[ "$FAILS" -eq 0 ] && echo "All required checks passed." || { echo "$FAILS check(s) failed."; exit 1; }
