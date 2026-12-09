#!/bin/sh
# Runs when the container starts, so that one image works wherever Keycloak is, and offers the languages chosen
# for this deployment (19.6).
set -eu
HTML_ROOT="${HTML_ROOT:-/usr/share/nginx/html}"

if [ -n "${KEYCLOAK_URL:-}" ]; then
  case "$KEYCLOAK_URL" in
    http://*|https://*) ;;
    *) echo "KEYCLOAK_URL must start with http:// or https://, but is: $KEYCLOAK_URL" >&2; exit 1 ;;
  esac
  # It goes into JavaScript, so anything that could end the string is refused.
  case "$KEYCLOAK_URL" in
    *[!A-Za-z0-9:/._~%-]*) echo "KEYCLOAK_URL holds characters a URL here should not: $KEYCLOAK_URL" >&2; exit 1 ;;
  esac
fi

# English is always offered, since missing text falls back to it. Each language needs its file in locales/,
# which can be mounted over the image's own to correct it or add a language without a rebuild.
languages="en"
for lang in $(printf '%s' "${FLOW_EA_LANGUAGES:-en,fr,pl}" | tr ',' ' '); do
  case "$lang" in
    *[!A-Za-z0-9-]*|'') echo "FLOW_EA_LANGUAGES holds something that is not a language tag: $lang" >&2; exit 1 ;;
  esac
  if [ ! -f "$HTML_ROOT/locales/$lang.json" ]; then
    echo "FLOW_EA_LANGUAGES lists $lang, but there is no $HTML_ROOT/locales/$lang.json" >&2
    exit 1
  fi
  case " $languages " in *" $lang "*) ;; *) languages="$languages $lang" ;; esac
done
list=$(printf '%s' "$languages" | sed 's/[^ ][^ ]*/"&"/g; s/ /, /g')

if [ -n "${KEYCLOAK_URL:-}" ]; then
  printf 'window.FLOW_EA_CONFIG = { keycloakUrl: "%s", languages: [%s] };\n' "$KEYCLOAK_URL" "$list" > "$HTML_ROOT/config.js"
else
  printf 'window.FLOW_EA_CONFIG = { languages: [%s] };\n' "$list" > "$HTML_ROOT/config.js"
fi
