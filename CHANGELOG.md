# Changelog

What changed in Unseeno, newest first. Everything listed here is live on https://unseeno.com/.

## v0.6: Amounts, timing and proof (28 December 2026)

### New
- **Sealed price conditions:** your price goes into the signature of its order. The engine refuses an order whose condition isn't the signed one.
- **Trade check:** after a trade, your browser reads the pool's price from the chain. It tells you whether your condition really held, and how much of the pool's price arrived.
- **Receipts:** save the proof of a checked trade. Anyone can check it again on the explorer page, without asking our server.
- **A real example:** the explorer page has the receipt of a stop-loss of ours to try the check with.
- **First steps:** a guide in the Trade room leads you to your first mission and ticks off what is done. The docs explain each step.
- **Connection notices:** the app tells you when you are offline, when Ink's public nodes don't answer, and when a buy is stuck and needs you.
- **Amounts and times in the Stranger Test:** if money leaves one of your wallets and nearly the same amount comes into another within a day, the buy stays on hold. A stranger could match the two.
- **Warning while a wallet waits for money:** its card says when the amount is too close to what you sent out that day, and how long to wait.
- **Warning before you send:** the app speaks up when two wallets send out nearly the same amount within a day.
- **Copies of loaded credits:** the server makes one every six hours, so a damaged database doesn't take your credits with it. The copies hold no orders and no wallet addresses. The last two are also kept encrypted outside the server.

### Changed
- **Clearer errors:** messages say what happened and what to do next.
- **No accidental second payment:** after an unconfirmed payment, the app warns you before you pay again.
- **Checks before your wallet opens:** unclear numbers, token contracts, your own address, and too little left for the network fee.
- **Split buys at a price:** the app and the docs now say that each part waits up to 15 more minutes once the price is there, so the parts don't trade together.
- **A second public node:** when one node of Ink fails, the app asks another.
- **Honest docs about copies:** they said that the database is never backed up. They now describe the copies of credits, and the weekly copy of the whole server that our hosting company makes.

### Fixed
- **Wallet guide:** it suggested moving profits to another fresh wallet, which ties the two together. It now says to use a new deposit address at your exchange.
- **Mission news:** one mission that could not be read held up the news about all the others.
- **Trade list:** it said "0 wallets" while it was still looking them up.
- **Small trades:** the ticket's warning used a fixed amount. It now follows Ink's network fee.
- **Waiting for the fee:** a mission's card now says when the network fee may be holding a small trade back.
- **Buy anyway:** if you bought in spite of the Stranger Test, the card said that the test had passed. It now says that a stranger could trace the wallet.

## v0.5: The Stranger Test (27 December 2026)

### New
- **The Stranger Test:** before a buy leaves a new wallet, the app follows its money back, the way a stranger would.
- **Buys on hold:** if the trail leads to a person, the buy waits and says what gives you away. You can still tell it to go.
- **Test any fresh wallet:** the wallet room runs the same test whenever you like.
- **Warnings before you send money out:** when the payment would tie your wallets together, or go back to the address that paid you.
- **Pay on Base or OP Mainnet:** for exchanges that don't know Ink. The money is tested there, and then carried over to the same wallet on Ink.

### Changed
- **Privacy guide:** the docs explain the test, and what it can't see.
- **A second node for the test:** when a public node doesn't answer, the app asks another one.
- **Credits in one press:** when an order needs credits that are still in your pocket, a button in the ticket loads them. Before, it sent you to another page.

## v0.4.1: Fixes from a holder’s review (27 December 2026)

### New
- **Changelog page:** this changelog is on the website.

### Changed
- **AI chat before you pay:** you can write your question before you have credits. The price is next to it.

### Fixed
- **Wrong launch notice:** while the app was still connecting, the trade room said that sending agents starts on launch day. It now says that it is connecting.
- **Trying again by itself:** the app does so when our server doesn't answer.
- **Token address on phones:** the bottom of every page shows the whole address. It was cut off.

## v0.4: One-use wallets (27 December 2026)

### New
- **Buy from new wallets:** a buy can run from 1, 2, 3 or 5 wallets made for it alone. The app splits the amount unevenly and shows what to withdraw to each address.
- **Parts at different times:** each part leaves on its own, up to 15 minutes after its money arrives. The parts keep their distance, even if you close the page and come back later.
- **Buy with what is there:** when less money arrives than planned.
- **Step-by-step guide:** [Trade without being recognised](https://unseeno.com/docs/#private) in the docs. It also says what still gives you away.

### Changed
- **Token page:** it shows which $UNSEE is ours and warns about copies.

### Fixed
- **Interrupted orders:** an order interrupted while it was being sent is never signed a second time.
- **Finished missions:** the card counts all of a mission's trades. It could stop after the first one.

## v0.3: Steadier missions and faster chat (27 December 2026)

### Changed
- **Faster chat:** chats start with the model that answered fastest in our tests, and move on to another one when a model is busy.

### Fixed
- **Several waiting buys:** they no longer count on the same WETH. Each one brings its own, and the app warns when your wallet is short.
- **Chat payments:** a question is never paid for twice.
- **Paying with ETH after a restart:** credits can be bought right after our server restarts.
- **ETH price after an outage:** after a longer one, the server watches the price again for a while before it accepts ETH.
- **Partly traded orders:** they say so.

## v0.2: Explorer (27 December 2026)

### New
- **Explorer:** [the page](https://unseeno.com/explorer/) lists the trades our engine settled, read from the chain. Our own trades are included, and the page says so.
- **Details for every trade:** what is public, and what never reached the chain.

### Security
- **Signed deals:** messages in private deals are signed, and the app only opens deals that their seller signed.
- **Stricter coin test:** coins are tested with the same kind of order that missions use, which catches more coins that can't be sold again.
- **No copies of our name:** coins that copy it are kept off the coin list, disguised spellings included.

## v0.1: Launch (27 December 2026)

The first public version, on Ink.

- **Trade room:** coins, charts and live trades, with orders at a price, right now or repeated.
- **Private agent:** waits for your price, takes profit and cuts losses. The rule is encrypted, and your money stays in your wallet until it trades.
- **AI timing:** an AI can pick the moment instead, and keeps a diary that only you can open.
- **Blind table:** waiting orders can match with each other before they go to the pool.
- **AI chat:** your browser encrypts each question to the locked chip that runs the model.
- **Private deals:** offers and messages that only people with the link can read.
- **Credits:** paid in public, spent without a name. Holders of $UNSEE can claim a share every day.
- **Fresh wallets:** made in your browser, with no history.

No outside firm has audited the code. The [docs](https://unseeno.com/docs/#limits) list the known limits.
