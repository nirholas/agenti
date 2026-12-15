#!/bin/sh
# The REST and tool APIs with curl. Start a server first:  npx -y @nirholas/x402-bazaar serve
BASE=${BASE:-http://localhost:8787}
set -eu
curl -s "$BASE/api/bazaar/stats"; echo
curl -s "$BASE/api/bazaar/search?q=weather&limit=3"; echo
curl -s "$BASE/api/bazaar/providers?limit=3"; echo
curl -s "$BASE/api/bazaar/arbitrage?limit=3"; echo
curl -s -X POST "$BASE/v1/tools/search_services" -H 'content-type: application/json' -d '{"query":"weather","limit":3}'; echo
