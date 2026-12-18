# Lobby and session flow sketches

Three clickable sketches of the same session flow, for comparing where the lobby lives. They run over the
bench's fake transport inside one page (`src/bench/fake-net.ts`), with scripted peers who join, chat, go
quiet and reconnect. Nothing here touches the real seat protocol, `play/main.ts` or the bench.

Run `npm run dev -- --port 5199` and open `/sketches/lobby/index.html`.

- View as host (default): create a session, copy the invite, watch three scripted peers arrive.
- View as guest: `?as=guest` (name entry, then join), `&invite=expired` or `&invite=wrong` for the invite error.
- The `dev` tab (top centre) switches view, sets the wire (normal, slow, vanish, refuse), and per peer toggles
  away, a reconnect and a kick; the host row rotates the invite (old links expire) and, as a guest, drives the
  scripted host (start, win, lose).

Shared code: `src/sketches/lobby/sim.ts` (session, host, guest and the peer script), `table.ts` (a stand-in 3D
table with name labels on the figures, not the real `PlayScene`), `common.ts` (DOM helpers, chat, the
invite-problem modal, the dev overlay), `sketch.css`.

Each sketch's own notes follow.

## B: separate pre-game lobby

`b.html`, `src/sketches/lobby/b.ts`. A lobby screen first: a party roster with a slot per character (the host
assigns from a menu, a guest takes an open slot), the people at the table with presence, a chat column, a ready
check and a Start button for the host. Start opens the table; chat comes along as a collapsible dock; a result
returns everyone to the lobby with a banner.

What the real implementation would change in `src/play/net.ts`:

- Player names: the `join` packet carries a short `name`; the host keeps a `players` list (id, name, instance,
  presence) next to `seats`. Presence ("away 15 s", "connection lost N s ago") needs the host's last-heard time
  sent in each snapshot; the heartbeat there already measures it.
- Assignment: the seat-to-character map already exists as rulings in the journal ("Also play X", host reassign).
  Keep it there, so replay stays the same; assign, claim and release in the lobby would be those same commands.
- Chat: not a journal command. A `chat` packet each way over the same link, kept by the host in memory (last N
  lines) and sent in snapshots or as its own packet; it must not touch history or revision.
- Ready, scenario choice and Start are lobby state outside the journal, until Start creates the table.
- A pre-start phase: the host publishes a lobby view before the journal exists; `snapshot` gains a `phase`.
