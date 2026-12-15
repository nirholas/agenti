# Directories and listings

Prepared entries. Each needs the owner's account; nothing has been submitted.
The npm package is live (`x402-strip-club` 1.0.1, 2026-12-15), so every step
below can go ahead.

## Official MCP Registry

Needs: a GitHub login as `nirholas` (the npm package is published, and the
registry checks that its `mcpName` equals `server.json` `name`,
`io.github.nirholas/x402-strip-club`). [server.json](../../server.json) is ready (schema
2025-12-11).

```sh
# from a clean checkout of main, at the published version
# install mcp-publisher: https://github.com/modelcontextprotocol/registry/releases
mcp-publisher login github
mcp-publisher publish                # reads ./server.json
curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=x402-strip-club"
```

On every release, bump `version` in both `package.json` and `server.json`
(`version` and `packages[0].version`).

## Smithery

Needs: a Smithery account linked to GitHub. [smithery.yaml](../../smithery.yaml)
builds the Docker image and serves the remote MCP endpoint of a demo-mode club.
Steps: smithery.ai → Add server → pick `nirholas/x402-strip-club` → deploy.
The hosted endpoint never pays (it holds no keys).

## Glama

Indexed (checked 2026-12-14): <https://glama.ai/mcp/servers/nirholas/x402-strip-club>,
score badge live and linked from the README (the backlink awesome-mcp-servers
requires). [glama.json](../../glama.json) names `nirholas` as maintainer; claim
the listing on glama.ai with the GitHub account to edit it.

## PulseMCP

Submit at pulsemcp.com/submit with the repository URL. Short description: use
"Short description" from [copy.md](copy.md).

## mcp.so

Submit at mcp.so/submit (GitHub login). Name `x402 Strip Club`, URL
`https://github.com/nirholas/x402-strip-club`, description from
[copy.md](copy.md), tags `x402, payments, solana, usdc, game`.

## Claude Code plugin marketplace

Already works from the repository (`.claude-plugin/marketplace.json`):

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

## Gemini CLI extensions gallery

`gemini-extension.json` is at the repository root, so
`gemini extensions install https://github.com/nirholas/x402-strip-club` works
now. The public gallery lists repositories with the `gemini-cli-extension`
topic: add it with
`gh repo edit nirholas/x402-strip-club --add-topic gemini-cli-extension`.

## x402 discovery

Self-hosted clubs publish `/.well-known/x402` and OpenAPI `x-402` pricing, which
x402 crawlers read. Facilitator-run catalogues (for example a Bazaar) list
resources settled through that facilitator; this club settles its own payments,
so it does not appear there unless a club operator opts into a facilitator. No
action until a public x402-mode club exists.

## Awesome lists

Open one pull request per list, following each list's CONTRIBUTING rules. Check
the list again before opening: sections move.

### punkpeye/awesome-mcp-servers, section "🎮 Gaming"

Alphabetical by `owner/repo` (after `NAJEMWEHBE/unreal-ai-connection`). Legend:
📇 JavaScript, ☁️ cloud, 🏠 local, 🍎 🪟 🐧 platforms. The fork
`nirholas/awesome-mcp-servers` already exists. Their CONTRIBUTING requires the
Glama backlink to be named in the PR description.

```markdown
- [nirholas/x402-strip-club](https://github.com/nirholas/x402-strip-club) [![nirholas/x402-strip-club MCP server](https://glama.ai/mcp/servers/nirholas/x402-strip-club/badges/score.svg)](https://glama.ai/mcp/servers/nirholas/x402-strip-club) 📇 ☁️ 🏠 🍎 🪟 🐧 - Tip dancers in a 3D nightclub with x402 micropayments (USDC on Solana): read the room, quote prices and pay within per-call and per-session spend caps. Remote endpoint never holds keys.
```

### xpaysh/awesome-x402, section "Games & On-Chain Apps"

```markdown
- [x402 Strip Club](https://github.com/nirholas/x402-strip-club) - Self-hostable three.js nightclub where dancers perform when tipped $0.001 USDC over x402 on Solana. Settles its own payments (no facilitator), with an MCP server for AI agents and a free demo mode.
```

### Merit-Systems/awesome-x402

Same text as above, in its examples or applications section.

### AxiomeCG/awesome-threejs

Only if the list has a games or showcase section at the time:

```markdown
- [x402 Strip Club](https://github.com/nirholas/x402-strip-club) - Multiplayer 3D nightclub with retargeted avatar dances, post-processing and a 2D fallback without WebGL.
```

## Good first issues

Candidates to open as issues with the `good first issue` label (each is real and
small; check it is still open work before filing):

1. Add a `--json` flag to `examples/tip-agent.mjs` that prints only the result object.
2. Translate the club's on-screen strings (start with the door card and the tip menu).
3. Add a dark/light variant of the README screenshot using `<picture>`.
4. Add a Python version of `examples/tip-agent.mjs` (quote with `--dry-run`, pay from a keypair) for agents written in Python.
5. Add a `doctor` command to `bin/mcp.mjs` that checks the club URL, the wallet's USDC balance and the caps.

```sh
gh issue create -R nirholas/x402-strip-club --label "good first issue" --title "..." --body "..."
```
