# Unseeno backend design

Chain: Ink mainnet (57073).

## Scope

- Private AI chat, paid with anonymous credits
- Private agent: price triggers, round trips, recurring orders, and missions that an AI times
- Blind table: opposite missions trade with each other instead of the pool
- Private OTC deals through encrypted links
- Free daily credits for $UNSEE holders
- Fresh wallets that the app makes in the browser. The backend knows nothing about them

A token check for honeypots and transfer taxes runs before missions and deals.

## No contracts of our own

The only contract of the project is the token itself. Users keep their money in their wallets, as WETH or tokens, and everything settles through contracts that others built:

| Contract | Used for |
|---|---|
| Seaport 1.6 | Checks and settles signed missions and deals |
| Uniswap v4 and its Universal Router | Trades and prices |
| WETH | ETH that a signature can move |
| `Simple7702Account` | Lets the operator wallet run several calls in one transaction (EIP-7702) |

- **A mission is one Seaport order.** It names the most the user gives and the least they receive. It can be filled in fractions (`units`), and only the operator wallet can settle it, because the operator is the order's zone (`agent-order.ts`, `seaport.ts`).
- **What Seaport guarantees:** the amount, the minimum after every fee, the deadline, and that nobody but the operator settles it. **What only the engine guarantees:** the trigger, the number of runs, the time between them, that an exit sells no more than its buy brought in, and that anything above the minimum reaches the user.
- **The operator lends the ETH** that a trade needs until the user's side arrives, inside one transaction (`trade-calls.ts`). It keeps nothing for others. A single buy or sell that is bigger than its balance is traded in parts, one per round. Runs of a repeated or AI mission stay whole, so each of them must fit into the balance.
- **The approval for Seaport is unlimited** and asked once per token. An exact one would publish the size of a hidden plan.
- **Credits** are paid with a plain transfer of a quoted amount to the treasury (`payments.ts`).
- **Holder credits** go by the smallest balance at the start of yesterday, the start of today and now, so borrowed tokens earn nothing (`holder-rewards.ts`).
- **Deals** are Seaport orders too, settled between both parties without the operator and without a fee. The goods are not locked.
- Tokens whose balances change on their own (rebasing tokens) are not supported.

## Ink specifics

Checked on Ink mainnet:

| Item | Value |
|---|---|
| Chain id | 57073 |
| Block time | 1 second |
| Uniswap v4 PoolManager | `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` |
| Universal Router | `0x112908daC86e20e7241B0927479Ea3Bf935d1fa0` |
| Seaport 1.6 | `0x0000000000000068F116a894984e2DB1123eB395` |
| Simple7702Account | `0x4Cd241E8d1510e30b2076397afc7508Ae59C66c9` |
| `eth_getLogs` limit | 1000 blocks per request |

- `npm run stack` and the live tests run on an anvil fork started with `--disable-min-priority-fee`. Anvil's usual 1 gwei tip is about 500 times Ink's price. Their temporary files go to `backend/cache/`.
- The launchpad hook on the HKT pool rejects a buy and a sell in the same block with `SandwichBlocked()`. The engine retries in a later block. The token check simulates the buy and the sell in separate blocks through `eth_simulateV1`. It trades like a mission, with an operator, a signed Seaport order, and new accounts and amounts each time, so a token has little to recognise the check by. An owner can still change a token's rules after the check.

## Server

Two separate processes:

- **API:** credits, daily holder credits, the AI proxy and encrypted OTC storage.
- **Engine:** opens agent rules, watches prices and submits orders. Rules are encrypted to the engine's key, so the API process cannot read them.

Anonymous credits use RSA blind signatures (RFC 9474). The server signs credits without seeing them, so its data cannot link a purchase to its use.

AI chat runs on NEAR AI Cloud. The browser encrypts prompts to the model's enclave with NEAR's official SDK, and our proxy only sees ciphertext and token counts. The SDK takes `/ai/v1` on our API as its base URL. When a model is full, the user gets a full refund and the error `AI_BUSY`. Attestations are public at the provider, so the proxy fetches them without our key. Chat signatures need our key, and therefore a session.

The browser verifies the enclave itself. Intel and NVIDIA refuse requests from websites, and AMD answers 429 to anyone who asks often, so `AttestationRelay` passes on Intel's and AMD's certificates and NVIDIA's verdicts. All of them are signed by their makers, and the browser checks those signatures, so the relay cannot forge them. NVIDIA's public keys come straight from NVIDIA.

### Credits and sessions

- The client creates the session name (`createBearer`) before it redeems credits. If the reply gets lost, it reads the balance under the same name.
- A chat first holds the most it can cost, then settles for the usage the provider reports. The API returns holds that a crash left behind when it starts.
- A credit payment counts after 5 blocks.
- ETH and token prices are the least favourable to the buyer in the last ten minutes. After a start, the API takes stablecoins only until it has watched the pools for `PRICE_WARM_UP_SECONDS`.
- `POST /holders/status` returns what is left to claim today, which is nothing after a claim. Repeating the same claim still returns the same signatures.
- The seller's address is part of the encrypted deal, so a copied deal cannot be passed off under another address.
- Everyone writes with their own key for each deal. The salt of the seller's order names the seller's key, so nobody else with the link can write as the seller. The app opens a deal only if its seller signed the terms.
- Creating an OTC deal costs `OTC_DEAL_CREDITS`. Reading and answering a deal is free for anyone who has the link. The store takes 2,000 active deals.

### Agent engine

- Each pool has its own queue, so a slow trade in one pool does not hold up another. A pool gets at most 5 trades per round: price triggers first, then the orders that have waited longest.
- A trade that needs more than 1.5 million gas is refused. Every trade is simulated once more right before it is sent.
- After a reverted transaction an order waits 1, 4, 16 and more seconds before the next attempt.
- `POST /tokens/pool` finds a token's pool, so users only need the token address.
- Only wallets with a private key can use the agent. Smart contract wallets are refused, because checking their signatures runs foreign code.
- Missions with the trigger `judgment` are decided by a model, see below.
- **Round trips:** a buy can bring its own sell (`AgentRule.exit`), signed at the same time. It is signed for more than the buy is expected to bring, and the engine sells only the units that the buy brought in, or what is left of them in the wallet. Such a sell runs once, needs a buy that traded, and never enters the blind table. Whatever ends the buy does not end the mission while bought tokens wait for their sell. The mission ends when the sell trades or time runs out.
- A floor accepts up to 30% less than its price (`FLOOR_TOLERANCE_PERCENT`), because a crash can jump past it. Below that the tokens stay in the wallet.

### Agents that think

`Thinker` (`src/agent/thinker.ts`) decides when each part of a signed order is traded. `runs` is the number of parts and `interval` keeps them at least 5 minutes apart.

- **What the model gets:** `observe` turns bars and trades into a short report in percent of the starting price (`market-view.ts`), and `describeSituation` adds the user's words, the pace, the mood and the agent's own notes (`mind.ts`). Never an address or a symbol.
- **What it may answer:** trade one part or wait, a reason, a note, when to look again, wake prices, and whether the user's words forbid a trade. `parseDecision` rejects anything unclear, and then nothing is traded.
- **Pace** (`pace.ts`) is enforced by code. In replays the model kept waiting for a better price until the time was gone, whatever its instructions said. That caused nearly all of its big losses. `isOverdue` trades a part shortly before its share of the time ends, and `earliestTrade` keeps it from spending more than one part ahead.
- **Stretch** is the distance from the four-hour average in usual moves. In 15-minute prices of nine Ink coins, sharp falls were usually followed by a bounce within one or two hours and sharp rises by a fall, in both halves of the data. Chasing momentum did worst in both. `turn` marks the moment a stretched price comes back, and the model gets it as a signal that helps its side.
- **Requirements:** the model lists every requirement in the user's words, with the numbers it compared and whether it holds, and says whether they are joined by "and" or "or". The code draws the conclusion (`parseDecision`): while they are not met, neither the model nor the clock can trade. Models that concluded on their own forgot the second of two requirements.
- **Budget:** 24 thoughts plus 144 per day. A thought costs about $0.0003 with the first model and $0.0006 with the second, a credit is $0.01, and `AGENT_AI_CREDITS_PER_DAY` is 10.
- **Models:** `AGENT_MODELS`, asked in this order through NEAR AI's encrypted client (`model.ts`). On 12 missions written after the instructions were finished, Qwen3.8-27B decided 24 of 24 right, Kimi K3.1 Pro 22 of 24 and DeepSeek V4.1 Flash 31 of 36. Answers are given without thinking aloud, which cost three times as much in the replays and traded no better.
- **Memory** is sealed to the engine in `agent_jobs.memory` and erased when the mission ends. The **diary** in `agent_diary` is sealed to a key that the browser made for this mission. It is deleted with the job.
- The API learns from `thinks` that a mission uses an AI, because it costs more. An engine that finds a `judgment` rule in a job that did not pay for it ends the job.

### Access

- The API listens on `HOST`, by default only on its own computer. Put a reverse proxy with TLS in front, and set `CLIENT_IP_HEADER` to the header that proxy writes.
- Requests are limited per client, and IPv6 clients by /64 network. Token checks, new deals and evidence count as several requests.
- Unexpected errors are logged by type and first path segment, never with their message.

## Market data

`src/market-main.ts` is a process of its own, without keys, contracts or a database. It can run before the launch.

- **Prices and trades** come straight from the `Swap` events of Uniswap v4 on Ink. The last seven days stay in memory; after a restart they are read again, newest first.
- **The list of coins** comes from GeckoTerminal's free API. Only pools against ETH with at least $1,000 of liquidity are listed, and each coin's deepest pool counts. Our own coin is always asked for by its address. Coins that use its name or ticker are left out, also with accents or digits in place of letters, and so are names that mix Latin letters with lookalikes from other alphabets. `TrapWatch` buys and sells every listed coin in a simulation, at most once in ten minutes. A coin that cannot be sold, or that costs more than half of the money, is marked `isTrap`. The app then shows it only in a search.
- **Logos** pass through this server, so the host of a picture never learns who looks at which coin.
- One transaction is shown as one trade, by its balance. Some tokens buy themselves back while a holder sells, which would otherwise look like a purchase by the seller.
- **The mood on X** (`mood.ts`) comes from Grok's X search if `GROK_API_KEY` is set. It is asked about the market and the six most traded coins, at most every four hours and only while somebody reads `/market/mood`. One question costs about $0.15. Only numbers are taken from the answer, because its words come from strangers. A coin with fewer than three posts has no mood.
- **The explorer page** shows the trades the engine settled in the last 30 days (`activity.ts`). They are Seaport orders with our operator as their zone. Which orders count comes from the calls the operator sent, because a hostile token could settle others in the same transaction. Wallets are counted and not listed. The page says that our own trades are included.
- It answers `/market/coins`, `/market/pools/:id?frame=15m`, `/market/mood`, `/market/activity` and `/market/logos/:address`. Requests are not logged.

## Blind table

The engine pairs two opposite orders whose triggers hold and settles both in one transaction (`src/agent/blind-table.ts`).

- **Price:** the pool's current price. A midpoint between both limits is avoided on purpose, because each side could compute the other's limit from it.
- **Steady price:** no match while the price is more than 1% away from what the last round saw.
- **Limits:** every part must meet both signed minimums after all fees. Seaport checks them again.
- **Partial fills:** a bigger order can be filled in part. The rest runs through the pool under the same limit.
- **Waiting time:** `tableSeconds` in the rule, at most one day. It restarts when the engine restarts.
- **Fees:** the protocol fee and half the network fee from each side.

## Data deletion

Finished agent rules and expired OTC deals are erased from the database file and its write-ahead log (`purgeDeleted`). If the other process is reading at that moment, the API completes the erasure within about a minute. Ended jobs disappear completely after their last day. The API copies only `sessions`, `chat_holds` and `spent_credits` every six hours (`backUpCredits`), so its own backups never hold a rule or a deal. `scripts/off-server-backup.ts` seals the newest one to a key of its own and keeps it on another computer. Hostinger also copies the whole server about once a week and keeps two copies. Those hold the database and the engine’s key, so a rule can outlive its erasure there by about two weeks.

## Privacy limits to state openly to users

- Until the engine runs in a verifiable enclave, the server owner can technically read agent rules.
- Balances, credit purchases and trades are visible on chain. A fresh wallet hides whose they are, as long as no transfer links it to a known wallet.
- After an order executes, its transaction data contains the whole order, including the signed minimum. A match shows both accounts. Orders that never execute never reach the chain.
- The operator cannot give less than the signed minimum, but could technically run an order before its trigger holds, or keep what a trade brings above the minimum. Seaport guarantees the limit, the engine everything else.
- Someone who can move a thin pool can push the price up to the signed limit, as with any direct pool trade.
- IP addresses and usage times can still reveal who someone is.
- A price that someone holds away from the market for several blocks still passes the 1% range. Only the user's own limit protects against that. A time-averaged price is not built.

## Deployment

1. `scripts/generate-keys.ts` creates the server keys and the operator wallet. Keep an encrypted backup.
2. The operator wallet gets ETH. Bigger trades than its balance are split, which costs the user more network fees and time.
3. Set `TREASURY_ADDRESS`, `OPERATOR_ADDRESS` and `ENGINE_PUBLIC_KEY`, and start the API and the engine behind the website's proxy.
4. After the token launch, set `PROJECT_POOL_KEY`. Credits and holder rewards open with it.

## Not decided yet

- The launchpad and its fee rules.
- The final trading fee. Proposal: 0.5%.
- Enclave hosting, an external audit and legal advice before public funds come in.
