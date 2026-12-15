# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

Fifty open-source services that let AI agents buy real things - booking, travel, shopping, and the infrastructure underneath, priced per request over x402

- Homepage: https://nirholas.github.io/x402-suite/
- Source: https://github.com/nirholas/x402-suite
- Primary language: JavaScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `README.md`: the catalog, the shared payment terms and the FAQ. Edited by hand.
- `docs/index.html`: the GitHub Pages landing page (Pages serves `docs/` on `main`). Carries the canonical link, Open Graph tags and JSON-LD.
- `docs/catalog.json`: machine-readable index of the fifty services (routes, prices, skill.md and manifest URLs). Served at `https://nirholas.github.io/x402-suite/catalog.json` and read by the plugin skill.
- `docs/sitemap.xml`, `docs/llms.txt`: crawler files for the Pages site.
- `plugins/x402-suite/`, `.claude-plugin/marketplace.json`: the Claude Code plugin with the `find-x402-service` skill.
- `generate.mjs`: the script that originally produced `README.md`, `docs/index.html` and `docs/catalog.json`. It reads a spec file at an absolute path outside this repository that no longer exists, so it cannot be run. Do not run it with another spec: it would overwrite the hand-edited README and landing page. Edit the three outputs directly and keep them consistent.
- `llms.txt`, `llms-full.txt`: GitHub-facing LLM files. `llms-full.txt` is the README with a header, so refresh it after README changes.

## Setup

No package manifest and nothing to install. This repository is an index, not a service. Each service is a separate repository under `github.com/nirholas` (see the catalog).

## Commands

No build, test or lint scripts. Check JSON with `node -e 'JSON.parse(require("fs").readFileSync("docs/catalog.json","utf8"))'` and verify catalog links still resolve after editing.

## Conventions

- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-suite/issues
- Questions and ideas: https://github.com/nirholas/x402-suite/discussions
- Security issues: report privately at https://github.com/nirholas/x402-suite/security/advisories/new, never in a public issue.
