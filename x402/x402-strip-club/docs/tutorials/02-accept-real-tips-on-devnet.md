# 2. Accept real tips on Solana devnet

In this tutorial you switch the club from demo mode to real x402 payments and tip
a dancer with real USDC on Solana devnet. Devnet money is free test money, so
nothing here costs anything, but the flow is exactly what runs on mainnet.

## Before you start

- Tutorial 1 done: the club runs with `npm start`.
- A Solana browser wallet: [Phantom](https://phantom.app),
  [Solflare](https://solflare.com) or [Backpack](https://backpack.app).

## Step 1: put your wallet on devnet

- **Phantom**: Settings → Developer Settings → turn on Testnet Mode, choose Solana Devnet.
- **Solflare**: Settings → Network → Devnet.
- **Backpack**: Settings → Solana → RPC connection → Devnet.

## Step 2: pick the wallet that gets paid

Tips go to `CLUB_PAY_TO`. Use a second account in your wallet (the "club
account"), so you can watch money arrive. Copy its address.

The receiving wallet needs a USDC token account before it can be paid. The easy
way to create one is to receive USDC once: open <https://faucet.circle.com>,
choose **Solana Devnet**, paste the club account's address and request USDC.

## Step 3: fund the buyer

Switch back to your first account, the buyer, and copy its address.

1. Get devnet SOL for network fees at <https://faucet.solana.com>.
2. Get devnet USDC at <https://faucet.circle.com> (Solana Devnet).

Your wallet should now show some SOL and some USDC on devnet.

## Step 4: start the club in x402 mode

```sh
npm run build
CLUB_PAYMENTS=x402 \
SOLANA_NETWORK=devnet \
CLUB_PAY_TO=<club account address> \
npm start
```

The startup log confirms the mode, network and recipient. If a setting is
wrong, the server stops and says which one.

## Step 5: look at a price

Ask for a dance without paying:

```sh
curl -si "localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba" | head -n 1
curl -s -D - -o /dev/null "localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba" \
  | grep -i '^payment-required:' | cut -d' ' -f2 | tr -d '\r' | base64 -d; echo
```

The first line is `HTTP/1.1 402 Payment Required`. The decoded header lists one
way to pay: the `exact` scheme on devnet, `amount` `"1000"` (that is $0.001),
the devnet USDC mint and your `payTo`.

## Step 6: tip in the browser

Open <http://localhost:8787/?express> and tip a dancer. `?express` skips the alley;
on an x402 club with a paid cover, the door card still asks for the cover first
(set `CLUB_COVER_PRICE=0` to make entry free while you test).

1. The checkout opens and shows the price, the network and the recipient.
2. The first time, it asks you to confirm that this is a real payment.
3. Your wallet opens with a USDC transfer of 0.001 to the club account. Approve it.
4. The checkout shows the steps: signing, settling, done.

The dancer performs, and the checkout's receipt links to the transaction on
Solscan.

Behind the scenes the server checked the signed transaction offline, simulated
it, sent it to devnet and waited for confirmation before returning the ticket.
[payments-x402.md](../payments-x402.md) explains each check.

## Step 7: check the money arrived

- Open the Solscan link from the receipt. The transaction shows a USDC
  `TransferChecked` of 0.001 to the club account.
- Switch your wallet to the club account: its USDC balance went up.
- `curl -s localhost:8787/api/club/tips?limit=1` shows the tip with your
  address as `payer` and the transaction signature.

## Step 8 (optional): pay your buyers' fees

By default the buyer pays the network fee in SOL. To let buyers pay with USDC
only, give the server a fee-payer wallet.

Create a keypair file:

```sh
node --input-type=module -e "
import { Keypair } from '@solana/web3.js';
import { writeFileSync } from 'node:fs';
const kp = Keypair.generate();
writeFileSync('fee-payer.json', JSON.stringify([...kp.secretKey]), { mode: 0o600 });
console.log(kp.publicKey.toBase58());
"
```

Send that address some devnet SOL from <https://faucet.solana.com>, then restart
the club with the key:

```sh
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<club account> \
CLUB_FEE_PAYER_KEY=./fee-payer.json npm start
```

The `402` now carries `extra.feePayer`. Tip again: the transaction's fee comes
from the fee-payer wallet and the buyer only spends USDC. Keep `fee-payer.json`
out of git; `.gitignore` does not know about it.

## What can go wrong

| Error | Fix |
|---|---|
| `insufficient_funds` | Get more devnet USDC, or devnet SOL if you pay your own fee |
| `simulation_failed` right away | The club account has no USDC token account yet: do step 2 |
| `settlement_timeout` | The public devnet RPC is busy. Try again, or set `SOLANA_RPC_URL` |
| The wallet shows mainnet | Put the wallet on devnet (step 1) |

## What you learned

- `CLUB_PAYMENTS=x402` turns every paid route into a real x402 resource.
- The server verifies and settles payments itself, with no facilitator.
- A fee payer is optional and lets buyers pay with USDC only.

Next: [tip from an AI agent](03-tip-from-an-ai-agent.md).
