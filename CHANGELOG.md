# Changelog

What changed in Unseeno, newest first. Everything listed here is live on https://unseeno.com/.

## v0.6: Amounts and timing (27 December 2026)

### New
- The Stranger Test now compares amounts and times across your wallets. If money leaves one of them and nearly the same amount comes into another within a day, the buy stays on hold, because a stranger could match the two.
- While a new wallet waits for money, its card warns you when the amount is too close to what you sent out that day, and says how long to wait.
- Sending out nearly the same amount from two wallets within a day gets a warning first.
- The server copies loaded credits every six hours, so a damaged database doesn’t take them with it. The copies hold no orders and no wallet addresses, and the last two are also kept encrypted outside the server.

### Changed
- The docs said that the database is never backed up. They now describe the copies of credits, and the weekly copy of the whole server that our hosting company makes.

## v0.5: The Stranger Test (27 December 2026)

### New
- Before a buy leaves a new wallet, the app follows its money back, the way a stranger would. If the trail leads to a person, the buy stays on hold and says what gives you away. You can still tell it to go.
- The wallet room runs the same test on any fresh wallet.
- Sending money out warns you when the payment would tie your wallets together, or when it goes back to the address that paid you.
- If your exchange doesn’t know Ink, you can pay on Base or OP Mainnet. The money is tested there, and then carried over to the same wallet on Ink.

### Changed
- The privacy guide in the docs explains the test, and what it can’t see.
- When a public node doesn’t answer the test, the app asks another one.
- When an order needs credits that are still in your pocket, one button in the ticket loads them. Before, it sent you to another page.

## v0.4.1: Fixes from a holder’s review (27 December 2026)

### New
- This changelog has a page on the website.

### Changed
- You can write your question in the AI chat before you have credits. The price is next to it.

### Fixed
- While the app was still connecting, the trade room said that sending agents starts on launch day. It now says that it is connecting, and it tries again by itself when our server doesn’t answer.
- Phones show our token’s whole address at the bottom of every page. It was cut off.

## v0.4: One-use wallets (27 December 2026)

### New
- A buy can run from 1, 2, 3 or 5 new wallets made for it alone. The app splits the amount unevenly and shows what to withdraw to each address.
- When a buy is split, each part leaves on its own, up to 15 minutes after its money arrives. The parts keep their distance, even if you close the page and come back later.
- If less money arrives than planned, you can buy with what is there.
- A step-by-step guide in the docs: [Trade without being recognised](https://unseeno.com/docs/#private). It also says what still gives you away.

### Changed
- The token page shows which $UNSEE is ours and warns about copies.

### Fixed
- An order interrupted while it was being sent is never signed a second time.
- The card of a finished mission counts all of its trades. It could stop after the first one.

## v0.3: Steadier missions and faster chat (27 December 2026)

### Changed
- Chats start with the model that answered fastest in our tests, and move on to another one when a model is busy.

### Fixed
- Several waiting buys no longer count on the same WETH. Each one brings its own, and the app warns when your wallet is short.
- A chat question is never paid for twice.
- Credits can be bought with ETH right after our server restarts.
- After a longer outage, the server watches the ETH price again for a while before it accepts ETH.
- Orders that traded only partly say so.

## v0.2: Explorer (27 December 2026)

### New
- The [explorer](https://unseeno.com/explorer/) lists the trades our engine settled, read from the chain. Our own trades are included, and the page says so.
- Every trade has details: what is public, and what never reached the chain.

### Security
- Messages in private deals are signed, and the app only opens deals that their seller signed.
- Coins are tested with the same kind of order that missions use, which catches more coins that can’t be sold again.
- Coins that copy our name are kept off the coin list, disguised spellings included.

## v0.1: Launch (27 December 2026)

The first public version, on Ink.

- **Trade room:** coins, charts and live trades, with orders at a price, right now or repeated.
- **Private agent:** waits for your price, takes profit and cuts losses. The rule is encrypted, and your money stays in your wallet until it trades. An AI can also pick the moment and keeps a diary that only you can open.
- **Blind table:** waiting orders can match with each other before they go to the pool.
- **AI chat:** your browser encrypts each question to the locked chip that runs the model.
- **Private deals:** offers and messages that only people with the link can read.
- **Credits:** paid in public, spent without a name. Holders of $UNSEE can claim a share every day.
- **Fresh wallets:** made in your browser, with no history.

No outside firm has audited the code. The [docs](https://unseeno.com/docs/#limits) list the known limits.
