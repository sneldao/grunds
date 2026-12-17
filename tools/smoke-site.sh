#!/bin/sh
# Deploy smoke check.
#
# The playtest found https://grunds.trustfall.xyz returning Vercel 404 on every
# path, with nothing in the repo to notice it. This is the 30-second gate: is
# the game actually being served, and is it the game?
#
#   npm run smoke:site
#   npm run smoke:site -- https://some-preview.convex.site
set -u
URL="${1:-https://grunds.trustfall.xyz}"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

if ! code=$(curl -sS -L --max-time 25 -o "$TMP" -w '%{http_code}' "$URL/" 2>/dev/null); then
  echo "FAIL  $URL/  request did not complete"
  exit 1
fi
if [ "$code" != "200" ]; then
  echo "FAIL  $URL/  → HTTP $code"
  echo "      A 404 here usually means no production deployment is attached to the domain."
  echo "      Check the Vercel grunds-proxy production deployment and the domain it serves."
  exit 1
fi

# A 200 that isn't the game is worse than a 404: it passes the check and fails the player.
if ! grep -q 'id="brief"' "$TMP"; then
  echo "FAIL  $URL/  → 200, but the morning brief is missing — this is not the game"
  exit 1
fi
if ! grep -qi 'grunds' "$TMP"; then
  echo "FAIL  $URL/  → 200, but nothing on the page says Grunds"
  exit 1
fi

echo "ok    $URL/  → 200, the brief and the sign are present"
