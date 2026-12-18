# Scrum Poker

<!-- TABLE OF CONTENTS -->
<details>
<summary>Table of Contents</summary>

1. [About The Project](#about-the-project)
   - [Built With](#built-with)
2. [Getting Started](#getting-started)
   - [Requirements](#requirements)
   - [Run Locally](#run-locally)
   - [Deploy by Hand](#deploy-by-hand)

</details>

<!-- ABOUT THE PROJECT -->
## About The Project

[![GitHub][github-shield]][github-url]
[![Live Site][site-shield]][site-url]

A lightweight Scrum poker app for blind story-point estimation, keeping agile teams unbiased until everyone votes.

The app runs on ASU Vibe Hosting at [scrum-poker.void.asu.edu][site-url]. It is a public, anonymous, realtime planning poker room: WebSockets with one Durable Object per room, no sign-in, and only short-lived room state (see Limits). Self-checks: `node src/room.test.ts` (room logic) and `node src/e2e.mjs ws://localhost:5173` (two clients against `just local`).

### Limits

All hard limits live in `src/limits.ts`. At most 30 rooms exist at once (reserved atomically in the registry Durable Object; the 31st gets "All tables are full"), and every room holds at most 20 players and 30 spectators, with 60 sockets in total including ones not yet joined. Each room is one Durable Object that rebroadcasts the full state to every socket on each change, so cost grows with seats times messages, and 20 seats is also what the table layout shows. A room is capped at 200 rounds (the dealer cannot deal past it) and keeps one history entry per finished round. Each connection is limited to about 20 messages per second. Everything stored expires: a room is deleted after 7 days from creation or 2 days without a message, join or leave, and pit boss attempt records after 1 minute. An hourly registry alarm deletes expired rooms even when nobody is connected, and age is also checked on every message. Empty rooms: a room is deleted (storage wiped, registry entry removed) the moment the last player presses Leave, or when the last player is gone for good (Leave, or away past the grace) while spectators remain: spectators never keep a room alive, each gets `{closed, empty}` ("Everyone left this room.") and is disconnected. While a player is only away within the grace, the room is not empty yet. If the last player's socket just closes (refresh, tab close, network drop) and nobody is connected, the room is kept for a 20 second grace (`AWAY_GRACE_MS`) so a refresh finds it, then the registry sweep deletes it if no player is left or no socket is connected. The same 20 seconds apply to a player whose socket closed without Leave: the seat and pick stay (greyed as away), then the seat is removed. A player whose socket is still open but has sent nothing at all (not even a heartbeat) for 30 seconds (`SILENT_KICK_MS`) is closed by the server and treated the same way, so such a player is removed about 50 seconds after the last sign of life; the check runs when any other client in the room sends a message. Reveal: the server stores `revealAgree` (2+ card voters, all on one row, coffee and no card excluded, "?" counts as a value) at the moment of the reveal; clients play a 🤝 bubble on every seat once when the state moves into revealed with it set.

Only app config and secrets (`PIT_BOSS_PASSWORD`, `void.lock.json`) are exempt.

[Back to top](#scrum-poker)

<!-- BUILT WITH -->
## Built With
- [![Void](https://img.shields.io/badge/void-000000.svg?style=for-the-badge)](https://void.cloud/)
- [![React](https://img.shields.io/badge/react-%2320232a.svg?style=for-the-badge&logo=react&logoColor=%2361DAFB)](https://react.dev/)
- [![Vite](https://img.shields.io/badge/vite-%23646CFF.svg?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
- [![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
- [![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
- [![NodeJS](https://img.shields.io/badge/node.js-6DA55F?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
- [![pnpm](https://img.shields.io/badge/pnpm-%234a4a4a.svg?style=for-the-badge&logo=pnpm&logoColor=f69220)](https://pnpm.io/)

### Suggested Dev Tools
- [![IntelliJ IDEA](https://img.shields.io/badge/IntelliJIDEA-000000.svg?style=for-the-badge&logo=intellij-idea&logoColor=white)](https://www.jetbrains.com/idea/)
- [![Visual Studio Code](https://img.shields.io/badge/Visual%20Studio%20Code-0078d7.svg?style=for-the-badge&logo=visual-studio-code&logoColor=white)](https://code.visualstudio.com/)
- Void CLI docs, shipped with the package after install: `node_modules/void/docs/` (start with `guide/quickstart.md` and `reference/cli.md`)

[Back to top](#scrum-poker)

<!-- GETTING STARTED -->
## Getting Started

### Requirements
- NodeJS 24.22 or newer on the 24 line (see `.node-version`). Void 1.4 does not run on Node 25.
  ```shell
  brew install node@24
  export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
  ```
- pnpm, through Corepack: `corepack enable`
- [just](https://github.com/casey/just), the command runner for the recipes in `justfile`: `brew install just`. Run `just` with no arguments to list the recipes.
- An ASU login with access to the `scrum-poker` project on ASU Vibe Hosting

If `pnpm` fails with an HTTP 500 from `jfrog-cloud.devops.asu.edu`, your `~/.npmrc` points at the ASU Artifactory mirror and the mirror is failing. Move `~/.npmrc` aside for the install, then put it back.

### Run Locally
1. Install dependencies, then allow Void's postinstall script (`void prepare`) to run:
```shell
pnpm install
pnpm approve
```
2. Start the dev server:
```shell
just local # runs pnpm dev
```
The splash page is served at `http://localhost:5173/`.

3. Check types and build before committing:
```shell
pnpm exec tsc --noEmit
pnpm build
```

### Deploy by Hand
Deploys run from your machine. ASU Vibe Hosting does not enable managed GitHub builds, so pushing to GitHub does not deploy.

1. Connect to the platform once per checkout:
```shell
pnpm exec void connect https://void.services.asu.edu
```
2. Deploy:
```shell
just deploy # runs pnpm exec void deploy --platform void --project scrum-poker
```
3. Confirm the project is still protected by ASU sign-in:
```shell
pnpm exec void project zero-trust status
```
`Effective` should read `protected`.

On macOS, the first CLI run under a new Node binary asks for access to the Void login stored in your keychain. Allow it, or run `pnpm exec void account login` again.

[Back to top](#scrum-poker)

[github-shield]: https://img.shields.io/badge/github-%23121011.svg?style=for-the-badge&logo=github&logoColor=white
[github-url]: https://github.com/mldelaro/scrum-poker
[site-shield]: https://img.shields.io/badge/void.asu.edu-8C1D40.svg?style=for-the-badge
[site-url]: https://scrum-poker.void.asu.edu/
