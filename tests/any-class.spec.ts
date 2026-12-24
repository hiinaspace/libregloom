// Whole GH2E games in the real page with every starting class, one player holding all characters and choosing at random: what the
// table offers must always lead somewhere. Fails on a table with no way forward and on a button in the bar that is refused.
// The rules-only version, which plays far more games, is tools/class-survey.ts. Needs the private import; skips without it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { newCampaignKind, recruitParty } from '../src/camp/new-campaign';
import { importedJournal, seatMembers } from '../src/camp/table';
import { importRules } from '../tools/lib/campaign-table';
import { playKey, tableCode } from '../src/play/net';
import { joinRoom, ready, roomLink, viewOf } from './play-helpers';

const IMPORT = join(process.env.LIBREGLOOM_CACHE ?? join(homedir(), '.cache/libregloom'), 'gh2e');
const seconds = Number(process.env.ANY_CLASS_SECONDS ?? 20);
const salt = Number(process.env.ANY_CLASS_SEED ?? 1);
/** `strong` loads the party's modifier decks and walks it toward the fight, so games are won and the later rooms, the win and its bar are met too. */
const strong = process.env.ANY_CLASS_STRONG === '1';
/** `guest` puts every character in a guest's hands, in a page of its own; the host only helps when the guest has nothing to press. */
const guest = process.env.ANY_CLASS_GUEST === '1';
/** `table` is a real evening: the host and two guests play one character each at the same time, and every few seconds somebody's page reloads. */
const table = process.env.ANY_CLASS_TABLE === '1';
/** `lag` holds every message between the pages for this many milliseconds, half again more or less, in order: players far apart. */
const lag = Number(process.env.ANY_CLASS_LAG ?? 0);
/** `swap` (with `table`): the host keeps handing characters to other players at any moment, whatever is being asked, as when somebody drops out. */
const swap = process.env.ANY_CLASS_SWAP === '1';
const parties = [['tinkerer', 'mindthief', 'cragheart'], ['spellweaver', 'cragheart', 'silent-knife'], ['mindthief', 'bruiser', 'spellweaver'], ['tinkerer', 'silent-knife', 'bruiser']];

test.describe('any starting class', () => {
  test.skip(!existsSync(join(IMPORT, 'manifest.json')), 'no private GH2E import');
  for (const [i, party] of parties.entries()) for (const scenario of ['1', '2']) {
    test(`${party.join(', ')} in scenario ${scenario}: every offer leads somewhere`, async ({ page, context }, info) => {
      test.setTimeout((seconds + 60) * 1000);
      const seed = salt * 100 + i * 10 + Number(scenario);
      if (lag) await context.addInitScript(ms => {
        const d = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'onmessage')!;
        Object.defineProperty(RTCDataChannel.prototype, 'onmessage', { ...d, set(f: (e: MessageEvent) => void) {
          let free = 0; // when the last message arrived: the next never overtakes it
          d.set!.call(this, (e: MessageEvent) => { free = Math.max(free, Date.now() + ms * (.5 + Math.random())); setTimeout(() => f.call(this, e), free - Date.now()); });
        } });
      }, lag);
      const rules = await importRules(IMPORT);
      const { state } = recruitParty(rules, newCampaignKind('gh2e')!, party.map((classId, n) => ({ name: `P${n + 1}`, classId })));
      const ids = state.members.map(m => m.id);
      // Three times the hit points, so random play lives long enough to use the cards and meet the later rooms.
      const members = seatMembers(state, rules, ids).map(m => ({ ...m, maxHp: (m.maxHp ?? 10) * (strong ? 8 : 3), ...(strong ? { modifiers: Array.from({ length: 20 }, () => 'x2') } : {}) }));
      const journal = importedJournal({ scenario, members: ids, assign: Object.fromEntries(ids.map(id => [id, 0])) }, members, 'gh2e', seed);
      await page.goto('/zoo.html');
      const code = tableCode(); const kept = playKey(code.split('.')[0]);
      await page.evaluate(([k, j]) => localStorage.setItem(k as string, JSON.stringify(j)), [kept, journal] as const);
      await page.goto(`/play.html?monsterDelay=0#host=${code}`);
      await ready(page);
      let player = page;
      if (guest) {
        player = await context.newPage();
        await joinRoom(player, await roomLink(page), 'Guest');
        const seat = (await viewOf(player))!.seat;
        for (const id of ids.keys()) await page.evaluate(([h, s]) => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'claim', hero: `h${h}`, seat: s, keep: true }), [id, seat] as const);
        await expect.poll(async () => (await viewOf(player))!.controls.length).toBe(ids.length);
        // The host's page: a press in its bar when the table has waited on it for a while, noted so the report says what guests cannot do alone.
        await page.evaluate(() => {
          const w = window as unknown as { playView(): { revision: number }; helped: Record<string, number> }; w.helped = {}; let last = -1, since = 0;
          setInterval(() => {
            const v = w.playView(); if (v.revision !== last) { last = v.revision; since = Date.now(); return; }
            if (Date.now() - since < 6000) return;
            const b = [...document.querySelectorAll<HTMLButtonElement>('#decision button')].find(x => !x.disabled && !/GM mode|undo|reopen|send results/i.test(x.textContent ?? ''));
            if (!b) return;
            const k = `${b.textContent} @ ${(document.querySelector('#decision')?.textContent ?? '').slice(0, 90)}`; w.helped[k] = (w.helped[k] ?? 0) + 1; since = Date.now(); b.click();
          }, 100);
        });
      }
      const playPage = async ([ms, s0, bold, remote, kept, seats]: readonly [number, number, boolean, boolean, string[] | null, number[] | null]) => {
        let own = kept; const host = kept?.includes('h0') ?? false; const swaps: Record<string, number> = {}; let nextSwap = Date.now() + 500;
        type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
        const w = window as Any; let r = s0 * 7919 + 1;
        const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
        const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
        const tick = (n = 0) => new Promise(done => setTimeout(done, n));
        const bar = () => [...document.querySelectorAll<HTMLButtonElement>('#decision button')].filter(b => !b.disabled && !/GM mode|undo|propose/i.test(b.textContent ?? ''));
        const look = () => `${w.playView().revision}|${document.querySelector('#decision')?.innerHTML}`; // the markup, since picking a card only changes its highlight
        const refused: Record<string, number> = {}; const pressed: Record<string, number> = {};
        /** After an action: the host's answer, which a guest waits for. */
        const settle = async (from: number) => { await tick(); for (let i = 0; remote && i < 400 && w.playView().revision === from; i++) await tick(5); };
        const send = (a: Any) => { w.playSubmit(a); };
        /** Steps over open floor from every hex to the nearest living monster on the board, else to the nearest closed door. */
        const field = () => {
          const v = w.playView(); const k = (h: Any) => `${h.q},${h.r}`;
          const foes = v.figures.filter((f: Any) => f.kind === 'monster' && f.alive !== false).map((f: Any) => f.hex);
          const doors = v.board.props.filter((x: Any) => x.kind === 'door');
          const goals = foes.length ? foes : doors.filter((x: Any) => !x.open).map((x: Any) => x.hex);
          const floor = new Set([...v.board.rooms.filter((x: Any) => x.revealed).flatMap((x: Any) => x.tiles.map(k)), ...doors.map((x: Any) => k(x.hex))]);
          const d = new Map<string, number>(goals.map((g: Any) => [k(g), 0])); const queue = [...goals];
          while (queue.length) { const h = queue.shift() as Any; for (const [q, y] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) { const n = { q: h.q + q, r: h.r + y }; if (floor.has(k(n)) && !d.has(k(n))) { d.set(k(n), d.get(k(h))! + 1); queue.push(n); } } }
          return (h: Any) => d.get(k(h)) ?? 99;
        };
        /** A pick on the board for what the table asks now. */
        const answer = (c: Any): Any => {
          const step = (x: Any) => ({ type: 'hero', step: x });
          if (c.kind === 'move' && c.hexes.length) { const far = bold && rnd() < .85 ? field() : null; const x = (far ? [...c.hexes].sort((a: Any, b: Any) => far(a.hex) - far(b.hex))[0] : pick(c.hexes)) as Any; return step({ kind: 'move', hex: x.hex, ...(c.mode === 'teleport' ? {} : { route: x.path }) }); }
          if (c.kind === 'attack' && c.area?.anchors.length) { const a = pick(c.area.anchors) as Any; return step({ kind: 'attack', anchor: a.hex, orient: pick(a.orients) }); }
          if (c.kind === 'attack' && !c.area && c.targets.length) return step(c.every ? { kind: 'attack' } : { kind: 'attack', targets: [...c.targets].sort(() => rnd() - .5).slice(0, c.count === 'all' ? c.targets.length : c.count) });
          if (c.kind === 'targets' && c.targets.length) return step({ kind: 'targets', targets: c.targets.slice(0, c.count === 'all' ? c.targets.length : c.count) });
          if (c.kind === 'force' && c.hexes.length) return step({ kind: 'force', hex: (pick(c.hexes) as Any).hex });
          if (c.kind === 'summon' && c.hexes.length) return step({ kind: 'summon', hex: pick(c.hexes) });
          if (c.kind === 'hexes' && c.hexes.length) return step({ kind: 'hexes', hexes: [pick(c.hexes)] });
          return null;
        };
        const until = Date.now() + ms; let same = 0, last = -1, summonRests = 0;
        while (Date.now() < until) {
          const v = w.playView();
          if (!v) { await tick(20); continue; } // the host's page is reloading
          if (v.result) break;
          if (seats) {
            const asked = v.pendingDefence ? 'damage' : v.hero?.choice?.kind ?? (v.phase === 'select' ? 'cards' : v.current?.kind ?? v.phase);
            if (host && Date.now() > nextSwap - (asked === 'monster' ? 0 : asked === 'summon' || asked === 'damage' ? 1000 : 600)) {
              nextSwap = Date.now() + 1500; swaps[asked] = (swaps[asked] ?? 0) + 1;
              // Whoever is being asked loses the character, most of the time.
              const h = rnd() < .7 && v.heroes.find((x: Any) => x.id === (v.pendingDefence?.target ?? v.current?.id)) || pick(v.heroes) as Any;
              send({ type: 'claim', hero: h.id, seat: pick(seats.filter(x => x !== h.seat)), keep: true }); await tick(); continue;
            }
            own = v.controls;
          }
          if (own) { /* the test watches a shared table for quiet spells, across reloads */ }
          else if (v.revision !== last) { last = v.revision; same = 0; } else if (++same > (remote ? 160 : 60)) return { stuck: document.querySelector('#decision')?.textContent ?? '(no bar)', revision: v.revision, round: v.round, refused, pressed, swaps, summonRests, result: null };
          if (v.phase === 'select') {
            const h = v.heroes.find((x: Any) => !x.ready && !x.exhausted && (!own || own.includes(x.id)));
            if (h) {
              const hand = [...(h.hand ?? [])].sort(() => rnd() - .5);
              if (hand.length < 2 || (h.discard.length >= 2 && rnd() < (bold ? .04 : .3))) send({ type: 'plan', hero: h.id, plan: { rest: true } });
              else send({ type: 'plan', hero: h.id, plan: { cards: [hand[0].id, hand[1].id], lead: hand[0].id } });
            }
            await settle(v.revision); continue;
          }
          // Each player answers for their own character; the host's page answers for the monsters.
          if (own && !(v.pendingDefence ? (own.includes(v.pendingDefence.target) || (host && !v.heroes.some((x: Any) => x.id === v.pendingDefence.target))) : v.current?.kind === 'hero' ? own.includes(v.current.id) : host)) { await tick(20); continue; }
          const c = v.hero?.choice; const me = v.current?.kind === 'hero' ? v.heroes.find((x: Any) => x.id === v.current.id) : null;
          if (me && v.hero && me.plan && 'rest' in me.plan) summonRests++;
          if (!v.pendingDefence && same < 40) {
            const a = c && rnd() < (bold ? .96 : .8) ? answer(c) : null;
            if (a) { send(a); await settle(v.revision); continue; }
            if (me && !v.hero && me.plan && 'cards' in me.plan && me.used.length < 2 && rnd() < .9) {
              const left = me.plan.cards.filter((x: Any) => !me.used.some((u: Any) => u.card === x.id)); const taken = me.used[0]?.half;
              if (left.length) { send({ type: 'use', card: (pick(left) as Any).id, half: taken === 'top' ? 'bottom' : taken === 'bottom' ? 'top' : rnd() < .5 ? 'top' : 'bottom' }); await settle(v.revision); continue; }
            }
          }
          // The host's engine ends monster turns. A guest pressing that too, a millisecond before the next press, has the next one dropped: guests send one action at a time.
          // A strong party has hit points to spare and needs its cards to last until the win.
          // Losing cards instead of the damage: move one to the lost pile first (the keyboard's way), now and then two.
          if (!bold && v.pendingDefence?.damage !== undefined && !document.querySelector('#tray .pile.lost .pending') && rnd() < .5) {
            const rows = [...document.querySelectorAll<HTMLElement>('#tray[data-mode="lose"] :is(.card-list.hand, .pile.discard) [data-card][role="button"]')];
            for (const r of rows.slice(0, 2)) { r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await tick(10); }
          }
          // A long rest: one discarded card goes to the lost pile before it can be confirmed.
          if ([...document.querySelectorAll<HTMLButtonElement>('#decision button:disabled')].some(x => x.textContent === 'Lose it and rest')) { const rows = [...document.querySelectorAll<HTMLElement>('#tray[data-mode="lose"] .pile.discard [data-card]')]; if (rows.length) { pick(rows).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await tick(10); } }
          const suffer = bold && v.pendingDefence ? bar().find(x => /^Suffer/.test(x.textContent ?? '')) : undefined;
          const b = suffer ?? pick(bar().filter(x => !remote || v.current?.kind !== 'monster' || !/^End .* turn$/.test(x.textContent ?? '')));
          if (!b) { await tick(20); continue; }
          const before = look(); const label = (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\d+/g, 'N').slice(0, 60); const asked = (document.querySelector('#decision')?.textContent ?? '').slice(0, 120);
          pressed[label] = (pressed[label] ?? 0) + 1;
          const wasMine = v.current?.kind === 'hero' || v.pendingDefence;
          b.click(); if (b.matches('.monster-choice [data-option]')) await tick(30); else await settle(v.revision); // picking an option of a monster's tie is this page's own business
          if (wasMine && look() === before) { for (let i = 0; i < (remote ? 60 : 1) && look() === before; i++) await tick(60); if (own && look() === before) { bar().find(x => x.textContent === b.textContent)?.click(); await tick(1500); } if (look() === before) { const k = `${label} @ ${asked} -> ${document.querySelector('#message')?.textContent ?? ''}`; refused[k] = (refused[k] ?? 0) + 1; } }
        }
        let v = w.playView(); while (!v) { await tick(20); v = w.playView(); }
        return { left: v.figures.filter((f: Any) => f.kind === 'monster' && f.alive !== false).length, closed: v.board.props.filter((x: Any) => x.kind === 'door' && !x.open).length, bar: document.querySelector('#decision')?.textContent, stuck: null, revision: v.revision, round: v.round, refused, pressed, swaps, summonRests, result: v.result };
      };
      let out = {} as Awaited<ReturnType<typeof playPage>>; let reloads = 0;
      if (!table) out = await player.evaluate(playPage, [seconds * 1000, seed, strong, guest, null, null] as const);
      else {
        const seats = [page]; const ids = [0]; const swaps: Record<string, number> = {}; const room = await roomLink(page);
        for (const n of [1, 2]) {
          const p = await context.newPage(); await joinRoom(p, room, `Guest ${n}`); const seat = (await viewOf(p))!.seat; seats.push(p); ids.push(seat);
          await page.evaluate(([h, s]) => (window as unknown as { playSubmit(a: unknown): void }).playSubmit({ type: 'claim', hero: h, seat: s, keep: true }), [`h${n}`, seat] as const);
          await expect.poll(async () => (await viewOf(p))!.controls).toEqual([`h${n}`]);
        }
        const all: Record<string, number> = {}; const end = Date.now() + seconds * 1000;
        let quiet = 0, seen = -1;
        for (let turn = 0; Date.now() < end; turn++) {
          const outs = await Promise.all(seats.map((p, n) => p.evaluate(playPage, [5000, seed * 100 + turn * 3 + n, strong, true, [`h${n}`], swap ? ids : null] as const)));
          for (const o of outs) for (const [k, n] of Object.entries(o.refused)) all[k] = (all[k] ?? 0) + n;
          out = { ...(outs.find(o => o.stuck) ?? outs[0]), refused: all };
          for (const o of outs) for (const [k, n] of Object.entries(o.swaps)) swaps[k] = (swaps[k] ?? 0) + n;
          const moved = out.revision - Object.values(swaps).reduce((a, b) => a + b, 0); // a character changing hands is not the game going on
          if (moved === seen) quiet++; else { quiet = 0; seen = moved; }
          if (quiet >= 3) out.stuck = (await Promise.all(seats.map(p => p.evaluate(() => document.querySelector('#decision')?.textContent ?? '(no bar)')))).join(' || ');
          if (out.stuck || out.result) break;
          const who = seats[turn % 3]; await who.reload(); await ready(who); reloads++;
        }
        const last = await Promise.all(seats.map(viewOf));
        await expect.poll(async () => new Set((await Promise.all(seats.map(viewOf))).map(v => v?.revision)).size, { message: `every page shows the same table (${last.map(v => v?.revision)})` }).toBe(1);
        console.log(`${party.join('+')} s${scenario}: ${reloads} reloads, revision ${out.revision}, round ${out.round}, ${out.result ?? 'running'}${swap ? `, changed hands during ${JSON.stringify(swaps)}` : ''}`);
      }
      const dir = process.env.ANY_CLASS_OUT;
      if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${party.join('+')}-s${scenario}-${seed}.json`), JSON.stringify({ out, helped: guest ? await page.evaluate(() => (window as unknown as { helped: unknown }).helped) : {}, journal: await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), kept) })); }
      await info.attach('journal', { body: await page.evaluate(k => localStorage.getItem(k)!, kept), contentType: 'application/json' });
      expect(out.stuck, `the table stopped at revision ${out.revision}, round ${out.round}`).toBeNull();
      expect(out.refused, 'buttons in the bar that did nothing').toEqual({});
      expect(out.revision).toBeGreaterThan(20);
    });
  }
});
