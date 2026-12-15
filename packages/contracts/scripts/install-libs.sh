#!/usr/bin/env bash
# Fetches the Solidity libraries at pinned commits into lib/ (which git ignores).
set -euo pipefail
cd "$(dirname "$0")/.."

fetch() {
  local repo=$1 dir=lib/$2 sha=$3
  if [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)" = "$sha" ] && [ "$(git -C "$dir" rev-parse --show-toplevel)" = "$PWD/$dir" ]; then
    echo "$dir is at $sha"
    return
  fi
  rm -rf "$dir"
  git init -q "$dir"
  git -C "$dir" fetch -q --depth 1 "https://github.com/$repo" "$sha"
  git -C "$dir" checkout -q FETCH_HEAD
  echo "fetched $dir at $sha"
}

fetch foundry-rs/forge-std forge-std bf647bd6046f2f7da30d0c2bf435e5c76a780c1b
fetch OpenZeppelin/openzeppelin-contracts openzeppelin-contracts cab19933c33c2ad1d4c7a84864a3601dddfd16f3
fetch Uniswap/permit2 permit2 cc56ad0f3439c502c246fc5cfcc3db92bb8b7219
