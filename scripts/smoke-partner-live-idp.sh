#!/usr/bin/env bash
# Only contact operator-supplied authorize endpoints. Never send client secrets.
set -euo pipefail
BASE="${1:-http://127.0.0.1:8787}"
if [[ "${PARTNER_LIVE_IDP:-}" != "1" ]]; then
  echo "PARTNER_LIVE_IDP_OPEN reason=requires_verified_oauth_endpoints"
  exit 0
fi

for partner in endao weread; do
  variable="${partner^^}_OAUTH_AUTHORIZE_BASE"
  endpoint="${!variable:-}"
  if [[ "$endpoint" != https://* ]]; then
    echo "PARTNER_LIVE_IDP_OPEN reason=missing_$variable"
    exit 1
  fi
  # Strict match to the independently supplied URL. A public study link, a
  # placeholder or the local mock cannot serve as proof of an authorize flow.
  curl -fsS --max-time 15 "$BASE/v1/partners/$partner/start?ref=John.1" |
    node -e '
      const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const url = new URL(data.url);
      const id = url.searchParams.get("client_id");
      if (!data.ssoEnabled || data.mockIdp || !id || id === "CONFIGURE" ||
          url.origin + url.pathname !== process.argv[1] ||
          !url.searchParams.has("redirect_uri")) process.exit(1);
    ' "$endpoint"
  curl -sS --max-time 12 --output /dev/null "$endpoint"
  echo "PARTNER_LIVE_START_${partner}_OK"
done
echo "PARTNER_LIVE_IDP_OK"
echo "PARTNER_LIVE_TOKEN_EXCHANGE_OPEN reason=requires_authorized_exchange"
