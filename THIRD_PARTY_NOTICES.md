# Third-party notices

Code in this repository that was adapted from other projects. Each part keeps its original license. The projects under `x402/` carry their own `LICENSE` files.

| Where | Adapted from | Copyright | License | What changed |
|---|---|---|---|---|
| `packages/conformance` (limits model and scenarios) | [proofofian/x402-budget-conformance](https://github.com/proofofian/x402-budget-conformance) | Copyright (c) 2026 Ian Staley | [MIT](./packages/conformance/LICENSE-x402-budget-conformance) | Ported from Python to TypeScript. New merchant, runner and wallet adapters |
| `packages/cli/src/commands/mcp-install.ts` (app list and config locations) | [vAPI-Network/vapi-network](https://github.com/vAPI-Network/vapi-network) | vAPI Network contributors | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Rewritten for agenti. Sets a budget, keeps existing settings, and uses the Codex command |

agenti is not affiliated with or endorsed by these projects.
