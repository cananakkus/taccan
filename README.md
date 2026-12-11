# Murmur

A team word game of whispers, played in the browser at https://play.wleeaf.dev/murmur/.

Two sides, the **Sun** and the **Moon**, share a board of words (4×4 quick, or 5×5 classic).
Each side has one **Whisperer** who secretly sees which words belong to which side. The
Whisperer gives one word and a number (“OCEAN 2”); their **Listeners** pick words one at a
time. A word of their own colour keeps the turn going (up to the number plus one), a
**Cloud** or the other side's word ends it, and the one **Eclipse** word loses the round at
once. The first side to find all its words wins.

- **Solo:** one tap and you play with three bots, as a Listener (a bot whispers to you) or as
  the Whisperer (bot Listeners read your whispers). Bots play in Turkish and English.
- **Rooms:** share a link; 2–8 people, no account; bots take the empty seats; host settings for
  board size, a whisper/guess timer, word language and bot level; one-tap rematch; voice chat.
- **Play parties:** Murmur is a party game (private `/_party/*` contract, bot seats supported).
- Turkish and English throughout; phone first.

## Run

```sh
npm install
npm run dev        # http://localhost:3000 (Vite middleware, no build needed)
npm test           # engine, bots, rooms, party contract, server, network helpers
npm run build && npm start   # production: serves dist/
npm run clues -- tr 30 normal   # read 30 bot whispers on random boards
```

Node 22.16 or newer (`node:sqlite`).

## Layout

- `server/game.js`: one round as pure state (deal, whispers, picks, turns, the end).
- `server/bots.js`: bot Whisperers and Listeners, reading `lexicon/<lang>.json`.
- `server/rooms.js`: solo games, rooms, party matches, seats, clocks, what each player sees.
- `server/server.js`: HTTP, the `/ws` socket, the party adapter, account sign-in, voice.
- `src/`: the page (vanilla JS + Vite). `src/rules.js`, `src/words.js` and `src/i18n.js` are
  shared with the server.
- `tools/lexicon/`: builds the association tables from the native word lists
  (`tools/lexicon/{tr,en}.txt`) with two language models; see the header of `build.mjs`.

## Privacy and state

Murmur keeps no history. Rooms live in memory. On a restart the live rooms are written once to
`STATE_FILE` and read back (then deleted) by the next start, so a deploy does not end games.
Party matches are kept in `PARTY_DATA_FILE` only while they matter: 15 minutes after their
result, 4 hours at most. Empty rooms go after 10 minutes, finished ones after 30. Nothing logs
player names, whispers or chat, and the game data is not backed up.

## Environment

| Variable | Use |
| --- | --- |
| `PORT`, `HOST` | listen address (3000, 0.0.0.0) |
| `STATE_FILE` | where live rooms wait out a restart (`/data/rooms.json` in Docker) |
| `PARTY_SECRET` | enables the private party contract (32+ characters) |
| `PARTY_DATA_FILE`, `PARTY_NOTIFY_URL` | party match store; the party service's notify URL |
| `PLAY_ACCOUNT_SECRET`, `PLAY_ACCOUNT_URL` | optional Play account sign-in (unset: guests only) |
| `VOICE_SERVICE_URL`, `VOICE_SERVICE_KEY` | Play voice broker for relay credentials (application `murmur`) |
| `TURN_HOST`, `TURN_SHARED_SECRET` | fallback: TURN REST credentials minted locally |
| `MURMUR_TIME_SCALE` | scales bot thinking time (tests) |

The Docker image copies its build inputs by name (see `Dockerfile`); add new ones there.
