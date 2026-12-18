// Shared sketch simulation: a lobby host, guests and scripted peers talking over the bench's fake
// transport (src/bench/fake-net.ts). This is NOT the seat protocol (src/play/net.ts); it only stands in
// for "player names, chat and assignments" so the three UI sketches have something live to show.
import { fakeNet, type FakeNet } from '../../bench/fake-net';
import type { Link } from '../../link';
import type { NetMode } from '../../bench/state';

export const HEROES = [
  { id: 'brute', name: 'Brute', color: '#cf6a48' },
  { id: 'tinkerer', name: 'Tinkerer', color: '#4a90d9' },
  { id: 'scoundrel', name: 'Scoundrel', color: '#9370db' },
  { id: 'hatchet', name: 'Hatchet', color: '#4ec98f' },
];
export const SCENARIOS = [
  { id: 'salt-vault', name: 'The Salt Vault', note: 'bundled encounter, two guardians' },
  { id: 'zoo-elements', name: 'Rules zoo: elements', note: 'infuse and consume' },
  { id: 'zoo-summons', name: 'Rules zoo: summons', note: 'summons and doors' },
];
export const heroName = (id: string) => HEROES.find(h => h.id === id)?.name ?? id;

export type Presence = 'here' | 'away' | 'gone';
export interface PlayerView { id: string; name: string; host: boolean; presence: Presence; since: number; ready: boolean }
export interface ChatMsg { n: number; at: number; from: string | null; name: string; text: string }
export interface Snapshot {
  rev: number; room: string; phase: 'room' | 'table'; scenario: string; round: number;
  players: PlayerView[]; assign: Record<string, string | null>; chat: ChatMsg[]; result: 'won' | 'lost' | null;
}
export type Cmd =
  | { t: 'chat'; text: string } | { t: 'claim'; hero: string } | { t: 'release'; hero: string }
  | { t: 'assign'; hero: string; to: string | null } | { t: 'ready'; on: boolean } | { t: 'scenario'; id: string }
  | { t: 'start' } | { t: 'finish'; result: 'won' | 'lost' } | { t: 'room' } | { t: 'kick'; player: string };
type ToHost = { t: 'join'; name: string; instance: string; token: string } | { t: 'pong' } | { t: 'cmd'; cmd: Cmd };
type ToGuest = { t: 'snap'; snap: Snapshot; you: string } | { t: 'ping' } | { t: 'refused'; why: 'expired' | 'wrong' } | { t: 'kicked' };

const uid = () => crypto.randomUUID().slice(0, 8);
export const AWAY_MS = 3500;

// ---------------------------------------------------------------- host
export class LobbyHost {
  readonly room = 'tbl' + uid();
  token = `${this.room}.${uid()}`;
  readonly retired = new Set<string>();
  private players: (PlayerView & { instance: string })[] = [];
  private links = new Map<string, Link>();
  private heard = new Map<string, number>();
  private assign: Record<string, string | null> = Object.fromEntries(HEROES.map(h => [h.id, null]));
  private chat: ChatMsg[] = [];
  private n = 0; private rev = 0;
  phase: 'room' | 'table' = 'room'; scenario = SCENARIOS[0].id; round = 1; result: 'won' | 'lost' | null = null;
  readonly id: string;
  private stopNet: () => void; private beat: ReturnType<typeof setInterval>;
  constructor(readonly net: FakeNet, readonly hostName: string, readonly autoAssign: boolean, private onChange: () => void) {
    this.id = 'p' + uid();
    this.players.push({ id: this.id, name: hostName, host: true, presence: 'here', since: Date.now(), ready: true, instance: 'host' });
    this.say(`${hostName} opened the session.`);
    this.stopNet = net.local(this.room, true, link => this.connect(link));
    this.beat = setInterval(() => this.tick(), 1000);
  }
  invite() { return this.token; }
  rotateInvite() { this.retired.add(this.token); this.token = `${this.room}.${uid()}`; this.say('The host made a new invite.'); this.broadcast(); return this.token; }
  close() { clearInterval(this.beat); this.stopNet(); }
  snapshot(): Snapshot {
    return { rev: this.rev, room: this.room, phase: this.phase, scenario: this.scenario, round: this.round, assign: { ...this.assign }, chat: this.chat.slice(-80), result: this.result,
      players: this.players.map(({ instance, ...p }) => p) };
  }
  private say(text: string, from: string | null = null, name = '') { this.chat.push({ n: ++this.n, at: Date.now(), from, name, text }); }
  private broadcast() {
    this.rev++;
    for (const p of this.players) this.links.get(p.id)?.send({ t: 'snap', snap: this.snapshot(), you: p.id } satisfies ToGuest);
    this.onChange();
  }
  private tick() {
    const now = Date.now(); let changed = false;
    for (const [id, link] of this.links) {
      link.send({ t: 'ping' } satisfies ToGuest);
      const p = this.players.find(q => q.id === id)!;
      const heard = this.heard.get(id) ?? now;
      if (p.presence === 'here' && now - heard > AWAY_MS) { p.presence = 'away'; p.since = heard; changed = true; }
    }
    if (changed) this.broadcast();
  }
  private connect(link: Link) {
    let pid: string | undefined;
    return {
      receive: (raw: unknown) => {
        const m = raw as ToHost;
        if (m.t === 'join' && !pid) {
          if (this.retired.has(m.token)) { link.send({ t: 'refused', why: 'expired' } satisfies ToGuest); setTimeout(() => link.close(), 800); return; }
          if (m.token !== this.token) { link.send({ t: 'refused', why: 'wrong' } satisfies ToGuest); setTimeout(() => link.close(), 800); return; }
          let p = this.players.find(q => q.instance === m.instance) ?? this.players.find(q => !q.host && q.presence === 'gone' && q.name.toLowerCase() === m.name.toLowerCase());
          const fresh = !p;
          if (!p) {
            p = { id: 'p' + uid(), name: m.name.trim().slice(0, 16) || 'Guest', host: false, presence: 'here', since: Date.now(), ready: false, instance: m.instance };
            this.players.push(p);
            if (this.autoAssign) { const free = HEROES.find(h => !this.assign[h.id]); if (free) this.assign[free.id] = p.id; }
          }
          p.instance = m.instance;
          pid = p.id;
          const old = this.links.get(pid); if (old && old !== link) old.close();
          this.links.set(pid, link); this.heard.set(pid, Date.now());
          if (fresh) this.say(`${p.name} joined.`); else if (p.presence !== 'here') this.say(`${p.name} is back.`);
          p.presence = 'here'; p.since = Date.now();
          this.broadcast();
        } else if (pid && m.t === 'pong') {
          this.heard.set(pid, Date.now());
          const p = this.players.find(q => q.id === pid);
          if (p && p.presence !== 'here') { p.presence = 'here'; p.since = Date.now(); this.say(`${p.name} is back.`); this.broadcast(); }
        } else if (pid && m.t === 'cmd') { this.heard.set(pid, Date.now()); this.act(pid, m.cmd); }
      },
      closed: () => {
        if (!pid || this.links.get(pid) !== link) return;
        this.links.delete(pid);
        const p = this.players.find(q => q.id === pid);
        if (p) { p.presence = 'gone'; p.since = Date.now(); this.say(`${p.name} lost connection.`); this.broadcast(); }
      },
    };
  }
  /** Permissive and high-trust: the host may do anything, anyone may take an open character. */
  act(by: string, cmd: Cmd) {
    const me = this.players.find(p => p.id === by); if (!me) return;
    const host = me.host;
    switch (cmd.t) {
      case 'chat': { const text = cmd.text.trim().slice(0, 300); if (text) this.say(text, by, me.name); break; }
      case 'claim': if (!this.assign[cmd.hero] || host) { this.assign[cmd.hero] = by; this.say(`${me.name} took the ${heroName(cmd.hero)}.`); } break;
      case 'release': if (this.assign[cmd.hero] === by || host) this.assign[cmd.hero] = null; break;
      case 'assign': if (host) {
        this.assign[cmd.hero] = cmd.to;
        const to = this.players.find(p => p.id === cmd.to);
        this.say(to ? `${me.name} gave the ${heroName(cmd.hero)} to ${to.name}.` : `${me.name} freed the ${heroName(cmd.hero)}.`);
      } break;
      case 'ready': me.ready = cmd.on; break;
      case 'scenario': if (host) this.scenario = cmd.id; break;
      case 'start': if (host) { this.phase = 'table'; this.result = null; this.round = 1; for (const p of this.players) if (!p.host) p.ready = false; this.say(`Scenario started: ${SCENARIOS.find(s => s.id === this.scenario)?.name}.`); } break;
      case 'finish': if (host) { this.phase = 'room'; this.result = cmd.result; this.say(cmd.result === 'won' ? 'Scenario won.' : 'Scenario lost.'); } break;
      case 'room': if (host) { this.phase = 'room'; this.result = null; } break;
      case 'kick': if (host && cmd.player !== by) {
        const p = this.players.find(q => q.id === cmd.player); if (!p) break;
        for (const h of HEROES) if (this.assign[h.id] === p.id) this.assign[h.id] = null;
        this.players = this.players.filter(q => q !== p);
        const l = this.links.get(p.id); this.links.delete(p.id); l?.send({ t: 'kicked' } satisfies ToGuest); setTimeout(() => l?.close(), 300);
        this.say(`${p.name} was removed.`);
      } break;
    }
    this.broadcast();
  }
}

// ---------------------------------------------------------------- guest
export type Conn = 'idle' | 'connecting' | 'live' | 'lost' | 'refused' | 'kicked';
export class LobbyGuest {
  conn: Conn = 'idle'; snap: Snapshot | null = null; you: string | null = null;
  lostAt: number | null = null; why: 'expired' | 'wrong' | null = null; silent = false;
  readonly instance = uid();
  private stop = () => {}; private link?: Link; private lastHeard = 0; private timers: ReturnType<typeof setInterval>[] = []; private noAnswer?: ReturnType<typeof setTimeout>;
  constructor(readonly net: FakeNet, readonly token: string, readonly name: string, private onChange: () => void) {}
  start() {
    this.conn = 'connecting'; this.lastHeard = Date.now(); this.onChange();
    this.stop = this.net.local(this.token.split('.')[0], false, link => {
      this.link = link;
      const join = () => link.send({ t: 'join', name: this.name, instance: this.instance, token: this.token } satisfies ToHost);
      join();
      const retry = setInterval(() => { if (this.conn === 'live' || this.conn === 'refused') clearInterval(retry); else join(); }, 900);
      return {
        receive: (raw: unknown) => {
          const m = raw as ToGuest; this.lastHeard = Date.now();
          if (m.t === 'ping') { if (!this.silent) link.send({ t: 'pong' } satisfies ToHost); if (this.conn === 'lost') join(); return; }
          if (m.t === 'refused') { this.finish('refused'); this.why = m.why; return; }
          if (m.t === 'kicked') { this.finish('kicked'); return; }
          if (m.t === 'snap') { clearTimeout(this.noAnswer); this.snap = m.snap; this.you = m.you; this.conn = 'live'; this.lostAt = null; this.onChange(); }
        },
        closed: () => { if (this.conn === 'live' || this.conn === 'connecting') { this.conn = 'lost'; this.lostAt = Date.now(); this.onChange(); } },
      };
    });
    clearTimeout(this.noAnswer);
    this.noAnswer = setTimeout(() => { if (!this.snap) { this.finish('refused'); this.why = 'wrong'; } }, 5000);
    this.timers.push(setInterval(() => {
      if (this.conn === 'live' && Date.now() - this.lastHeard > AWAY_MS) { this.conn = 'lost'; this.lostAt = this.lastHeard; this.onChange(); }
    }, 500));
  }
  private finish(c: Conn) { this.conn = c; this.stop(); this.timers.forEach(clearInterval); clearTimeout(this.noAnswer); this.onChange(); }
  send(cmd: Cmd) { this.link?.send({ t: 'cmd', cmd } satisfies ToHost); }
  /** Falls off the network for `ms`, then comes back with the same identity. */
  drop(ms: number) {
    if (this.conn !== 'live') return;
    this.link?.close(); this.stop(); this.timers.forEach(clearInterval); this.timers = [];
    this.conn = 'lost'; this.lostAt = Date.now(); this.onChange();
    setTimeout(() => { if (this.conn === 'lost') this.start(); }, ms);
  }
  close() { this.stop(); this.timers.forEach(clearInterval); clearTimeout(this.noAnswer); }
}

// ---------------------------------------------------------------- session
export interface SimPeer { name: string; guest: LobbyGuest; script: boolean }
export type Role = 'host' | 'guest';
export interface Me {
  role: Role; id: string | null; snap: Snapshot | null;
  conn: Conn; lostAt: number | null; why: 'expired' | 'wrong' | null;
  act(cmd: Cmd): void;
}

/** One in-page session. `as=host`: you create it and three scripted peers join. `as=guest`: a scripted host and two peers already exist and you join with a name. */
export class Session {
  readonly net = fakeNet('normal');
  host?: LobbyHost; peers: SimPeer[] = [];
  guest?: LobbyGuest;
  readonly role: Role; readonly invite: 'ok' | 'expired' | 'wrong';
  private subs = new Set<() => void>(); private pending = false; private timeouts: ReturnType<typeof setTimeout>[] = [];
  readonly opts: { autoAssign: boolean; botStartsWhenReady?: boolean };
  constructor(opts: { autoAssign: boolean; botStartsWhenReady?: boolean }) {
    const q = new URLSearchParams(location.search);
    this.opts = { ...opts, autoAssign: q.has('auto') ? q.get('auto') === '1' : opts.autoAssign };
    this.role = q.get('as') === 'guest' ? 'guest' : 'host';
    this.invite = (q.get('invite') as 'ok' | 'expired' | 'wrong') || 'ok';
    if (this.role === 'guest') this.botHost();
  }
  subscribe(fn: () => void) { this.subs.add(fn); return () => this.subs.delete(fn); }
  private emit = () => { if (this.pending) return; this.pending = true; queueMicrotask(() => { this.pending = false; this.subs.forEach(f => f()); }); };
  private at(ms: number, fn: () => void) { this.timeouts.push(setTimeout(fn, ms)); }
  get me(): Me {
    const s = this;
    if (this.role === 'host') {
      const h = this.host;
      return { role: 'host', id: h?.id ?? null, snap: h ? h.snapshot() : null, conn: h ? 'live' : 'idle', lostAt: null, why: null, act: c => h?.act(h.id, c) };
    }
    const g = this.guest;
    return { role: 'guest', id: g?.you ?? null, snap: g?.snap ?? null, conn: g?.conn ?? 'idle', lostAt: g?.lostAt ?? null, why: g?.why ?? null, act: c => s.guest?.send(c) };
  }
  // host perspective ------------------------------------------------
  createHost(name: string) {
    this.host = new LobbyHost(this.net, name || 'Host', this.opts.autoAssign, this.emit);
    this.emit();
    this.runScript();
  }
  private addPeer(name: string, script = true) {
    const guest = new LobbyGuest(this.net, this.host!.invite(), name, this.emit);
    const peer = { name, guest, script }; this.peers.push(peer); guest.start(); return peer;
  }
  private peer(name: string) { return this.peers.find(p => p.name === name); }
  private say(name: string, text: string) { this.peer(name)?.guest.send({ t: 'chat', text }); }
  /** The live script S watches: joins, chat, a peer going quiet, another dropping, all on a short clock. */
  runScript() {
    const free = () => HEROES.find(h => !this.host!.snapshot().assign[h.id])?.id;
    this.at(2500, () => this.addPeer('Maren'));
    this.at(4000, () => this.say('Maren', 'Hello! Who is holding the Brute?'));
    this.at(7000, () => this.addPeer('Tolliver'));
    this.at(9000, () => this.say('Tolliver', 'Hi both. I can take whatever is left.'));
    this.at(11000, () => { const p = this.peer('Tolliver'); const f = free(); if (f && !this.opts.autoAssign) p?.guest.send({ t: 'claim', hero: f }); });
    this.at(13000, () => this.addPeer('Wren'));
    this.at(16000, () => this.say('Wren', 'brb, kettle'));
    this.at(16500, () => { const p = this.peer('Wren'); if (p) p.guest.silent = true; });
    this.at(22000, () => this.say('Maren', 'Ready whenever the host is.'));
    this.at(24000, () => this.peer('Maren')?.guest.send({ t: 'ready', on: true }));
    this.at(30000, () => { const p = this.peer('Tolliver'); p?.guest.drop(9000); });
    this.at(34000, () => { const p = this.peer('Wren'); if (p) { p.guest.silent = false; p.guest.send({ t: 'chat', text: 'back. did I miss anything?' }); } });
    this.at(36000, () => { for (const n of ['Tolliver', 'Wren']) this.peer(n)?.guest.send({ t: 'ready', on: true }); });
  }
  // guest perspective -----------------------------------------------
  private bot?: LobbyHost;
  private botHost() {
    const h = this.bot = new LobbyHost(this.net, 'Brannoch', this.opts.autoAssign, this.emit);
    this.host = h;
    const startToken = h.invite();
    if (this.invite === 'expired') h.rotateInvite();
    const mk = (name: string) => { const g = new LobbyGuest(this.net, h.invite(), name, this.emit); this.peers.push({ name, guest: g, script: true }); g.start(); return g; };
    const maren = mk('Maren'); const tolliver = mk('Tolliver');
    this.at(1200, () => { maren.send({ t: 'chat', text: 'Brannoch says we start once everyone is in.' }); });
    this.at(2500, () => { tolliver.send({ t: 'chat', text: 'Evening all.' }); if (!this.opts.autoAssign) { const f = HEROES.find(x => !h.snapshot().assign[x.id]); if (f) tolliver.send({ t: 'claim', hero: f.id }); } });
    this.at(3000, () => { if (!this.opts.autoAssign) { const f = HEROES.find(x => !h.snapshot().assign[x.id]); if (f) maren.send({ t: 'claim', hero: f.id }); } });
    void startToken;
  }
  /** The invite the guest "clicked": good, expired or wrong. */
  guestToken() {
    if (this.invite === 'wrong') return 'tbl00000.deadbeef';
    return this.invite === 'expired' ? [...this.host!.retired][0] : this.host!.invite();
  }
  joinAsGuest(name: string, token = this.guestToken()) {
    this.guest?.close();
    this.guest = new LobbyGuest(this.net, token, name, this.emit);
    this.guest.start();
    this.at(1500, () => { if (this.guest?.conn === 'live' && this.guest.name === name) this.bot?.act(this.bot.id, { t: 'chat', text: `Welcome, ${name}.` }); });
    for (const p of this.peers) this.at(800, () => p.guest.send({ t: 'ready', on: true }));
    // the scripted host starts the scenario when the room is ready, and wins it a little later
    if (this.opts.botStartsWhenReady) {
      const iv = setInterval(() => {
        const s = this.bot!.snapshot();
        if (s.phase === 'room' && !s.result && s.players.filter(p => !p.host).every(p => p.ready) && s.players.length > 3) { clearInterval(iv); this.at(1500, () => this.bot!.act(this.bot!.id, { t: 'start' })); }
      }, 1000);
    }
  }
  // dev ---------------------------------------------------------------
  setNet(m: NetMode) { this.net.setMode(m); this.emit(); }
  hostDrops(ms: number) { this.setNet('vanish'); setTimeout(() => this.setNet('normal'), ms); }
  /** The scripted host (guest view) or you (host view) acting as the host. */
  hostAct(cmd: Cmd) { if (this.host) this.host.act(this.host.id, cmd); }
}

export function ago(since: number, now = Date.now()) { return Math.max(0, Math.round((now - since) / 1000)); }
export function presenceText(p: PlayerView, now = Date.now()) {
  if (p.presence === 'here') return 'here';
  return p.presence === 'away' ? `away ${ago(p.since, now)} s` : `connection lost ${ago(p.since, now)} s ago`;
}
