# Unseeno

Private trading agents, AI chat and deals on Ink (chain id 57073). Users keep their money in their own wallets: missions and deals settle through Seaport and Uniswap, and the project has no contract of its own besides its token. No outside firm has audited the code.

- [Backend design](docs/backend-design.md): how it works, trust limits and deployment
- [Changelog](CHANGELOG.md): what changed in each version
- `backend/`: API and engine processes, in TypeScript
- `frontend/`: website and app (`/app/`), in TypeScript with Vite. Its look and wording follow [DESIGN.md](frontend/DESIGN.md)
- `deploy/`: puts the website on the VPS

## Setup

Requires Node.js 24 or later. The local copy of Ink and the tests also need [Foundry](https://getfoundry.sh), which brings `anvil`.

```sh
cd frontend && npm install
cd ../backend && npm install
cp .env.example .env
node scripts/generate-keys.ts secrets
```

`backend/.env` and `backend/secrets/` hold private keys. Never commit or share them, and keep an encrypted backup of `secrets/`.

## Try it on this computer

The whole product runs on a local copy of Ink mainnet, with free money. Each command needs its own terminal:

```sh
cd backend && npm run stack    # copy of Ink, API and engine
cd frontend && npm run dev     # when the first one prints "Ready"
```

Open http://localhost:5173/app/, press "Connect wallet" and choose the test wallet. It holds free ETH and HKT, which stands in for the project token. The copy forgets everything when it stops. Chat needs `AI_API_KEY` in `backend/.env`, and every question costs real provider credit.

**Never connect a real wallet to the copy.** It uses Ink's chain id, so anyone who sees a transaction signed there could repeat it on the real chain.

## Run

In `backend/`, each in its own terminal:

```sh
npm run api
npm run engine
npm run market
```

`market` serves coins, charts and trades. It needs no keys.

`npm run build` in `frontend/` writes the website and the app to `dist/`. `VITE_API_URL` tells the app where the API is, and `VITE_RPC_URL` can replace the public Ink node. Without an API the app says that it is not open yet, and the website works as usual.

`api` and `engine` need the addresses in `.env`. The API is reachable only from the same computer until `HOST` is changed.

## Put the website online

```sh
bash deploy/deploy.sh
```

It builds the website and its three servers and uploads them over SSH to the server in `deploy/.env` (copy `deploy/.env.example`). Uploading takes a few minutes. The address is https://unseeno.com/, and `SITE_HOST=example.com` in front of the command changes it. The domain and its `www` name must point to the VPS first, because the server requests their certificates when the containers start.

The first time, put these files into `/opt/unseeno` yourself. The script never touches them:

| File | Content | Owner, mode |
|---|---|---|
| `secrets/api.json`, `secrets/engine.json` | Written by `generate-keys.ts` | 1000, 600 |
| `settings/shared.env` | `TREASURY_ADDRESS`, `ENGINE_PUBLIC_KEY`, `OPERATOR_ADDRESS`, `PROJECT_POOL_KEY`, `AI_API_KEY` | root, 600 |
| `settings/market.env` | `GROK_API_KEY` | root, 600 |
| `data/` | Empty folder for the database | 1000, 700 |

The VPS also runs other projects. Ours lives in `/opt/unseeno` with four containers and no open port: `unseeno-web` serves the pages, `unseeno-market` prices under `/market`, `unseeno-api` the API under `/api`, and `unseeno-engine` runs the agents. The server's Traefik finds the website through the labels in `deploy/compose.yaml`. Keep every name there starting with `unseeno`, because Traefik shares names between projects. The website keeps no visitor log, and the last three releases stay on the server.

Every six hours the API copies all credits into `/opt/unseeno/data/backups` and keeps the last two. Orders, diaries and deals are left out on purpose, because people are told that those get erased. These copies are on the same disk as the database, so they don’t survive a dead disk. The wallets that claimed holder credits that day are left out too, so after a restore they could claim once more. To restore a copy, stop `api` and `engine`, put it in place of `data/unseeno.db`, delete `unseeno.db-wal` and `unseeno.db-shm`, and start them again. Credits spent since that copy count as unspent again.

Another computer can keep encrypted copies outside the server. Put `BACKUP_SERVER`, `BACKUP_SSH_KEY`, `BACKUP_FOLDER` and `BACKUP_KEYS` in `backend/secrets/live/backup.env`, then run these in `backend/` with `node --env-file=secrets/live/backup.env scripts/off-server-backup.ts`:

- `keys` creates the key pair once, and prints the `BACKUP_PUBLIC_KEY` line to add to `backup.env`. Without the file at `BACKUP_KEYS`, nobody can open the copies. Only `open` needs it, so it can be kept somewhere else.
- `fetch` downloads and encrypts the newest copy, keeps the last two, and writes the result to `last-run.txt`. Schedule it every hour.
- `open <file> <to>` decrypts a copy.

To take it offline, run `docker compose down` in `/opt/unseeno`.

## Test

| Command | Folder | Covers |
|---|---|---|
| `npm test` | `backend/` | Backend, partly against a local chain |
| `npm test` | `frontend/` | Logic of the app: amounts, sealed messages, backups, missions |
| `npm run test:live` | `backend/` | Ink mainnet reads and an end-to-end run on a fork. With an AI key it also sends one paid chat |
