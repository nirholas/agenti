# @agenti/contracts

The Solidity behind [`@agenti/commerce`](../commerce).

| Contract | What it does |
| --- | --- |
| `LoxleyEscrow` | Locks one payment per request. The attestor named by the payer releases or refunds it; without a verdict anyone can return it after the deadline. No owner, no upgrades, no pause. Ported unchanged from [nirholas/loxley](https://github.com/nirholas/loxley). |
| `QuorumAttestor` | An attestor that needs M of N signatures (ERC-1271). Members and threshold are fixed at deployment. Holds no funds. |

**Not audited, and not deployed on a public network.**

## Build and test

Needs [Foundry](https://getfoundry.sh). The libraries are fetched at pinned
commits into `lib/`, which git ignores.

```bash
bash scripts/install-libs.sh
forge test
```

After changing a contract, refresh the ABI and bytecode that `@agenti/commerce`
ships:

```bash
forge build && node scripts/export-artifacts.mjs
```
