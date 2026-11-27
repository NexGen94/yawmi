#!/bin/sh
# Renders the security headers at container start (run by the nginx image's entrypoint from
# /docker-entrypoint.d before nginx starts). The policy stays exactly the built-in one, with
# connect-src 'self' alone, unless YAWMI_SUPABASE_ORIGIN names the Supabase project origin; then
# that one origin is added to connect-src and nothing else changes (issue #66, PR 75).
#
# YAWMI_SUPABASE_ORIGIN must be https://<host>[:port]: no path, query, fragment, wildcard,
# whitespace or second origin. Anything else stops the container (a policy wider than intended
# must never be served quietly). The output goes to /tmp (the root filesystem is read-only);
# /etc/nginx/security-headers.conf is a link to it.
set -eu

# The files are fixed. Only the tests pass other paths, as arguments: the image's entrypoint runs
# this script with none, and no environment variable can redirect it (security review, S7).
src="${1:-/etc/yawmi/security-headers.conf}"
dst="${2:-/tmp/yawmi/security-headers.conf}"
origin="${YAWMI_SUPABASE_ORIGIN:-}"

refuse() {
  echo "yawmi-csp: $1" >&2
  exit 1
}

mkdir -p "$(dirname "$dst")"
rm -f "$dst"

if [ -z "$origin" ]; then
  cp "$src" "$dst"
  exit 0
fi

# Only the characters of an https origin: this alone rejects spaces, newlines, '*', ';', quotes.
case "$origin" in
  *[!A-Za-z0-9.:/-]*) refuse "YAWMI_SUPABASE_ORIGIN has a character an origin cannot have" ;;
esac
label='[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
if ! printf '%s' "$origin" | grep -Eq "^https://${label}(\\.${label})+(:[0-9]{1,5})?\$"; then
  refuse "YAWMI_SUPABASE_ORIGIN must be https://<host>, with no path, query or wildcard"
fi

# A port, when given, is a real one; a host is a name, never an address (its last label has a letter).
host="${origin#https://}"
port=""
case "$host" in
  *:*) port="${host##*:}"; host="${host%:*}" ;;
esac
if [ -n "$port" ] && { [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; }; then
  refuse "YAWMI_SUPABASE_ORIGIN has a port outside 1-65535"
fi
case "${host##*.}" in
  *[A-Za-z]*) ;;
  *) refuse "YAWMI_SUPABASE_ORIGIN must name a host, not an address" ;;
esac

[ "$(grep -c "connect-src 'self';" "$src")" = "1" ] || refuse "the built-in policy has no single connect-src 'self'"
sed "s#connect-src 'self';#connect-src 'self' ${origin};#" "$src" > "$dst"
