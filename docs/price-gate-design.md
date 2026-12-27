# Price gate: design draft

Status: a draft. The engine and the app can use it, but it isn't deployed and the choice is hidden on unseeno.com. Both sides need its address: `PRICE_GATE_ADDRESS` on the servers and `VITE_PRICE_GATE` in the website. The engine refuses to start when the contract names another operator.

## Why

A price order names our operator wallet as its Seaport zone. Seaport enforces the least the user accepts, but the moment is up to our engine. Since v0.6 a browser finds an early trade after it happened. The gate makes that trade impossible, because Seaport asks a contract before it moves any tokens.

## Ways to do it

| Way | Verdict |
| --- | --- |
| Read the pool's current price in the contract | Rejected. The operator can push the pool, settle and push it back in one transaction. A buy also swaps before it settles, so its own swap would already have moved the price. |
| Record prices in one transaction and settle in a later one | Rejected. Each record can be faked the same way, and it adds a transaction to every order. |
| Ask a price oracle | Rejected. We know of no feed for coins of this size, and it would be one more party to trust. |
| Prove the pool's price at the end of an earlier block | Chosen. Ink's public nodes hand out the proof, and the contract checks it against the block's hash. |

## How it works

1. The user signs an order whose zone is the gate and whose zone hash is the hash of a condition: the pool, the price limits, the latest block at that moment, an order that must trade first, and a secret.
2. When the price is reached, the engine fetches that block's header and the proof of the pool's storage, and settles through Seaport with both.
3. Seaport calls the gate, which refuses unless all of this holds:
   - our operator settles, so nobody can reuse a signature that a partial trade has shown
   - the condition is the signed one
   - the buy of a round trip has traded before its sale
   - the block is newer than the signature and at most 60 blocks old
   - the proof leads from the block's hash to the pool's price
   - that price is at or beyond the signed limit

The gate holds no tokens or ETH, keeps no state, and has no owner, upgrade or off switch. Tokens stay approved to Seaport only. If the gate ever stopped working, its orders would not trade and the coins would stay in the wallets.

## What it costs

Measured on 27 December 2026 with a real proof of HKT's price:

| | Without the gate | With the gate |
| --- | --- | --- |
| Gas of the settlement, without the swap | 53,683 | 526,203 |
| Extra data | none | 7,264 bytes |
| Extra network cost at that day's price | none | about 0.0000012 ETH per trade |

## What it doesn't solve

- **A pushed price.** Whoever really moves the pool and holds it until a block ends can trigger an order, as with any stop-loss. In HKT's pool, 1% down took about 0.86 ETH of coins that day, and about 0.017 ETH in fees to push it and undo it, assuming a 1% fee each way. Thinner pools are cheaper to push.
- **Waiting.** The engine can still trade up to 60 blocks after the price was reached, or not at all.
- **The first minute of a round trip.** Seaport doesn't say when the buy traded, so a sale could use a price from up to 60 blocks before it.
- **Privacy.** The first trade of an order shows its condition to everyone. Today only the hash is visible. The rest of a partly traded order then has a public limit.
- **Other orders.** Orders that trade now, repeat or let the AI decide have no price to prove. They stay as they are.
- **Our website.** It builds the order that the user signs, so its code has to name the right gate.

## In the product

- The ticket asks for it per order: "Secret price", the default, or "Enforced price". Only orders that wait for a price have the choice. A buy split over several new wallets doesn't: each would publish the same price, which would show that they belong together.
- The address is written into the website. The app offers the gate only while our server names the same one, and refuses to sign when it stops doing so.
- `guard` in the app turns a price in ETH into a square root price. The contract's limit and the engine's own check agree to the last digit.
- The engine proves the price at the end of the block before the newest one. When a trade fails, it tries again with a newer block.
- Before the user signs, the app says that the condition becomes public with the first trade.
- Receipts and the public check stay. They cover the orders with a secret price.
- The docs on the website say that only the token is a contract of ours. That has to change on the day this goes live.

## Tested

The tests need Foundry, and once in `contracts/`: `npm install` and `git clone --depth 1 https://github.com/foundry-rs/forge-std lib/forge-std`. To try the choice in the app, run `npm run stack -- --price-gate` in `backend/`.

- `forge test` in `contracts/`: 12 tests inside the real Seaport, on a copy of Ink, with a real proof. Removing any one of the eight checks makes a test fail.
- `backend/test/price-gate.test.ts`: the engine with the contract on a local chain. Buys, round trips, two orders at the blind table, and an engine that lies about the price and gets refused.
- `backend/test/live/price-gate.test.ts`: orders from the app's own code against HKT's real pool on Ink, in a simulation that changes nothing. A buy and a sale trade when the price was reached and are refused when it wasn't. Each used about 1.11 million gas, and the engine's limit is 2 million.
- The app in a browser on a copy of Ink, from the ticket to a signed order that the server accepted.

Not tested: a real deployment, real money, a whole trade that starts in the browser, and pools other than HKT's.

## Before it could go live

1. Decide whether a condition may become public after its first trade.
2. An audit by someone else. The proof code comes from OpenZeppelin 5.6.1. The gate around it is ours and unreviewed.
3. Deploy, publish the source on Ink's explorer, and test with our own money before offering it to anyone.
