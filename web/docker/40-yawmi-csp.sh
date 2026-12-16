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
#
# W17: YAWMI_AUTH_CAPTCHA is empty (the policy above, byte for byte) or exactly `turnstile`: then
# Cloudflare Turnstile's one origin, a constant below, joins script-src and frame-src, the two
# directives its docs require (developers.cloudflare.com/turnstile/reference/content-security-policy).
# frame-src gets the origin alone, no 'self': the app embeds no frame of its own.
# Any other value stops the container. The flag works with the Supabase origin empty or set.
#
# C-48: /etc/yawmi/error-origin holds the error tracker's ingest origin, written at build from the
# web build's DSN (VITE_ERROR_DSN, see the Dockerfile): empty, the policy is as above; set, that one
# origin joins connect-src, checked like the Supabase origin. It is a build output, not a variable:
# the browser code and its policy come from the same build.
set -eu

# The files are fixed. Only the tests pass other paths, as arguments: the image's entrypoint runs
# this script with none, and no environment variable can redirect it (security review, S7).
src="${1:-/etc/yawmi/security-headers.conf}"
dst="${2:-/tmp/yawmi/security-headers.conf}"
error_origin_file="${3:-/etc/yawmi/error-origin}"
origin="${YAWMI_SUPABASE_ORIGIN:-}"
error_origin=""
if [ -f "$error_origin_file" ]; then
  error_origin="$(cat "$error_origin_file")"
fi
captcha="${YAWMI_AUTH_CAPTCHA:-}"
# A constant, never read from the environment.
turnstile_origin="https://challenges.cloudflare.com"

refuse() {
  echo "yawmi-csp: $1" >&2
  exit 1
}

mkdir -p "$(dirname "$dst")"
rm -f "$dst"

case "$captcha" in
  "" | turnstile) ;;
  *) refuse "YAWMI_AUTH_CAPTCHA must be empty or exactly turnstile" ;;
esac

# check_origin <value> <name>: refuses anything but https://<host>[:port].
check_origin() {
  # Only the characters of an https origin: this alone rejects spaces, newlines, '*', ';', quotes.
  case "$1" in
    *[!A-Za-z0-9.:/-]*) refuse "$2 has a character an origin cannot have" ;;
    *) ;;
  esac
  label='[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
  if ! printf '%s' "$1" | grep -Eq "^https://${label}(\\.${label})+(:[0-9]{1,5})?\$"; then
    refuse "$2 must be https://<host>, with no path, query or wildcard"
  fi

  # A port, when given, is a real one; a host is a name, never an address (its last label has a letter).
  host="${1#https://}"
  port=""
  case "$host" in
    *:*) port="${host##*:}"; host="${host%:*}" ;;
    *) ;;
  esac
  if [ -n "$port" ] && { [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; }; then
    refuse "$2 has a port outside 1-65535"
  fi
  case "${host##*.}" in
    *[A-Za-z]*) ;;
    *) refuse "$2 must name a host, not an address" ;;
  esac
}

# Every check comes before anything is written: a refused value leaves nothing rendered.
if [ -n "$origin" ]; then
  check_origin "$origin" YAWMI_SUPABASE_ORIGIN
fi
if [ -n "$error_origin" ]; then
  check_origin "$error_origin" "the error-origin file"
fi
if [ -n "$origin" ] || [ -n "$error_origin" ]; then
  [ "$(grep -c "connect-src 'self';" "$src")" = "1" ] || refuse "the built-in policy has no single connect-src 'self'"
fi
if [ -n "$captcha" ]; then
  [ "$(grep -c "worker-src 'self';" "$src")" = "1" ] || refuse "the built-in policy has no single worker-src 'self'"
fi

cp "$src" "$dst"
connect="'self'"
[ -z "$origin" ] || connect="$connect $origin"
[ -z "$error_origin" ] || connect="$connect $error_origin"
if [ "$connect" != "'self'" ]; then
  sed "s#connect-src 'self';#connect-src ${connect};#" "$dst" > "$dst.part"
  mv "$dst.part" "$dst"
fi
if [ -n "$captcha" ]; then
  sed "s#worker-src 'self';#script-src 'self' ${turnstile_origin}; frame-src ${turnstile_origin}; worker-src 'self';#" "$dst" > "$dst.part"
  mv "$dst.part" "$dst"
fi
