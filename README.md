# Murmur

A team word game of one-word clues, played in the browser at https://play.wleeaf.dev/murmur/.
The rules follow the classic party game of this genre; the name, look, card art and word lists
are Murmur's own.

## Rules

- **Board:** 25 words in a 5×5 grid. The key gives the starting team 9 cards and the other team
  8; there are 7 **neutral** cards and 1 **bomb**. The starting team is random, and the key
  shows who starts.
- **Teams:** **Orange** and **Blue**. Each has one **clue giver** and one or more **guessers**.
  Clue givers see the key; guessers see only the words.
- **Clue:** one word and a number: 0 to 9, or ∞ (unlimited). The clue may not be a word still
  showing on the board, a form of one, or part of one; such a clue is refused and the clue giver
  tries again (the turn does not end).
- **Guessing:** the guessers must make at least one guess and may make up to the number plus
  one (no limit after 0 or ∞). After the first guess they may end guessing at any time.
  Guessers tap cards to mark them (everyone on the team sees whose mark is on which card) and
  reveal a card with its ✓.
- **Results:** your own card: keep guessing. A neutral card: the turn ends. The other team's
  card: the turn ends and the card counts for them. The bomb: the guessing team loses at once.
- **Win:** a team wins as soon as all its cards are revealed, even when the other team revealed
  some of them. At the end the whole key is shown.

## Modes

- **Solo:** one tap and you play with three bots, as a guesser (a bot gives you clues) or as the
  clue giver (bot guessers read your clues). Bots play in Turkish and English.
- **Rooms:** share a link; 2–8 people, no account. In the lobby each player picks a team and a
  role; bots take the empty seats. The host sets the timer (off, quick or relaxed), the word
  language and the bot level, and can shuffle the teams. A clue log of every turn, one-tap
  rematch with the same seats, voice chat.
- **Play parties:** Murmur is a party game (private `/_party/*` contract, bot seats supported),
  played with the quick timer.
- Turkish and English throughout; phone first.

## Run

```sh
npm install
npm run dev        # http://localhost:3000 (Vite middleware, no build needed)
npm test           # engine, bots, rooms, party contract, server, network helpers
npm run build && npm start   # production: serves dist/
npm run clues -- tr 30 normal   # read 30 bot clues on random boards
```

Node 22.16 or newer (`node:sqlite`).

## Layout

- `server/game.js`: one round as pure state (deal, clue checks, picks, turns, the end).
- `server/bots.js`: bot clue givers and guessers, reading `lexicon/<lang>.json`.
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
player names, clues or chat, and the game data is not backed up.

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
