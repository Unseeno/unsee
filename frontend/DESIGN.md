# Unseeno website and app design

A film noir poster for a trading tool. The lead is a creature of liquid ink in a detective hat. It watches while a plan is waiting, and melts away when the plan is erased.

## The rule behind everything

**White is public, blue is private.** Every colour on the site follows from it: the halves of the offer cards, the step cards, the cells under "Who sees what", the words of a mission. Never use blue for decoration.

| Name | Value | Role |
|---|---|---|
| Black | `#000000` | Page background, always pure. Text on white and blue |
| Print | `#ffffff` | Public things, text on black |
| Ink | `#6675ff` | Private things |
| Blotter | `#f3c6cd` | Buttons on black, hat band, the link to the next page |

Black on Ink and Ink on Black both reach a contrast above 4.5:1.

## Type

- **Anton**, uppercase, for headings and anything meant to be read from across the room. Mission sentences, links and ciphertext use it in mixed case.
- **Atkinson Hyperlegible Next** for everything that explains. 18px and up (16px only for the crowd captions on phones), lines up to about 38rem.
- Page headlines span the screen. `--fit` on the `h1` is the font size in `vw` at which its longest line does so.

## Parts

- **Logo**: the creature's head, a ball of ink with eyes and hat. Never the hat alone, and no puddle. `npm run logo` renders it and the browser icons from the same shader, plus `logo-blue.png`, `logo-black.png` and `logo-transparent.png` at 1000 by 1000 for other websites. `npm run card` renders `card.jpg`, the picture shown next to a shared link.
- **Creature** (`src/creature/`): one shader, drawn into every `canvas.creature`. `data-rising` starts as a puddle and stands up, `data-hiding` pulls the hat over its eyes, `data-melted` leaves the hat. The pictures `public/creature*.webp` replace it without WebGL. Render them again when the shader changes.
- **Coins** (`src/audience.ts`): coins turn around and stare at the pointer. The blue one with the hat never does.
- **Offer cards**: left the problem in white, right the answer in blue. They stack like dealt cards on screens of at least 64rem by 44rem.
- **Changelog**: built from `CHANGELOG.md`. The next version is a blue slab with sealed lines, because only we know it; the latest release is printed in white.
- **Step cards**: numbered, because the steps happen in that order.
- **Who sees what**: a table of filled cells. On phones each row becomes a block.

## Pages

The homepage introduces: five problems, five answers, one link each. Every feature has a page with a demo, the steps, who sees what, the cost and what it can't hide. `/docs/` holds the exact numbers and names. When a number changes, change it in the docs and on the feature page.

Head, navigation and footer live in `src/partials/` and are included at build time.

## App

The app (`src/app/`) follows the same rule with real money.

- **Desk:** every room is one card in two halves. Blue holds what only the user sees, white what everyone sees, with the latest Ink block as proof that the chain is live. On phones white goes below blue.
- **Trade is a terminal.** Coins, chart and order panel share one screen; on narrow screens the coin list becomes a menu and the panel moves below the chart. The order panel is blue and the trade tape is white, so the rule holds here too. The blue line on the chart is the visitor's price: drag it, or move it with the arrow keys. "See it as others do" hides everything blue.
- **Candles** are white when the price rose and `--stop` when it fell. The scale shows market cap, because prices with many zeros are easy to misread. The TradingView mark stays on the chart, as its license asks.
- **Sentences instead of forms:** a deal and a sent mission read as a sentence, such as "Buy HKT with 0.01 ETH once it falls to 0.000003647 ETH".
- **Sheet before every signature:** it lists what stays with the user and what others will see, and its button names the action.
- **Creature:** it stands on the desk. It hides its eyes while the user types something private, and melts when a mission is erased.
- **Navigation:** in the header on wide screens, as a bar at the bottom on phones. The Credits tab shows the balance.
- **Belongings live in the browser.** After anything new that only this browser holds, a line above the title asks for a backup until one is saved. Every change is also copied to IndexedDB, which confirms its writes: `localStorage` alone can lose the last minutes in a crash. Transactions and posts wait for that copy.
- **Wallets** connect through RainbowKit, in our colors. It is the only part on React and loads when somebody presses "Connect wallet".

## Copy

Short, dry and a little noir. Sell with the visitor's own problem, then say what we do about it. Every claim has to be true of the code. Say what stays public next to what doesn't. No exclamation marks, no "revolutionary", no invented numbers.

## Motion

Motion answers the visitor or shows a change of state: the creature looks at the pointer, coins turn, words dissolve when a rule is erased. Nothing fades in on scroll. With reduced motion, everything jumps to its final state.

## Screens

Checked from 320 to 3440 pixels wide, in portrait and landscape. Navigation becomes a full-screen menu below 64rem, step cards stack below 68rem, everything else below 52rem.
