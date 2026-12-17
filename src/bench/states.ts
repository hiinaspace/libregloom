// The bundled bench states. Every one is built on the rules zoo's own boards and cards (src/content/zoo),
// so they are safe to ship; a state saved from a table over a private import stays on the machine it was made on.
import { BENCH_SCHEMA, type BenchSession, type BenchState, type BenchTable, type NetEvent, type Step } from './state';
import type { Hex } from '../hex';
import { bundledFixture } from '../content/zoo';

const table = (id: string, group: string, title: string, label: string, rest: Omit<BenchTable, 'schema' | 'kind' | 'id' | 'group' | 'title' | 'label'>): BenchTable =>
  ({ schema: BENCH_SCHEMA, kind: 'table', id, group, title, label, ...rest });
const session = (id: string, group: string, title: string, label: string, rest: Omit<BenchSession, 'schema' | 'kind' | 'id' | 'group' | 'title' | 'label'>): BenchSession =>
  ({ schema: BENCH_SCHEMA, kind: 'session', id, group, title, label, ...rest });

const solo: Step = { solo: true };
const hex = (q: number, r: number): Hex => ({ q, r });

export const TABLE_GROUPS = ['Choosing cards', 'Your turn', 'Monsters', 'Rest and exhaustion', 'Exploring', 'Endings'] as const;
export const SESSION_GROUPS = ['Hosting and joining', 'When the network misbehaves', 'Saved tables'] as const;

/** A table on a short network script: the guest's connection drops at 4 s and returns at 9 s. */
const hostDrops: NetEvent[] = [{ at: 4000, mode: 'refuse' }, { at: 9000, mode: 'normal' }];

/** The host goes quiet without closing anything at 3 s, and is heard again at 14 s. */
const hostSilent: NetEvent[] = [{ at: 3000, mode: 'vanish' }, { at: 14000, mode: 'normal' }];

/** A table already two characters into a round, for the session states that need a table to talk about. */
const midRound = { source: { fixture: 'zoo/monster-round' }, steps: [{ choose: 'first' as const }, { endTurnsUntil: 'scribe' as const }] satisfies Step[], monsters: 'run' as const };

export const benchStates: BenchState[] = [
  // ---- table states ------------------------------------------------------------------------------------------------
  table('cards-three-heroes', 'Choosing cards', 'Choosing cards for three heroes', 'One tab, three hands, nothing chosen yet.', {
    source: { fixture: 'zoo/push-into-trap' }, steps: [solo], monsters: 'run',
  }),
  table('half-played-move', 'Your turn', 'A half played, a move to choose', 'The Ropewright played Stride’s bottom: move 4 is lit, the hound blocks the way.', {
    source: { fixture: 'zoo/hero-moves' }, monsters: 'run', ui: { actor: 'rope' },
    steps: [solo, { choose: { rope: ['hero-vault', 'hero-stride'] } }, { endTurnsUntil: 'rope' }, { use: { card: 'hero-stride', half: 'bottom' } }],
  }),
  table('aoe-placement', 'Your turn', 'Placing an area attack', 'Burst is played: choose where it lands and which way it faces.', {
    source: { fixture: 'zoo/hero-areas' }, monsters: 'run', ui: { actor: 'rope' },
    steps: [solo, { choose: { rope: ['hero-burst', 'hero-cleave'] } }, { endTurnsUntil: 'rope' }, { use: { card: 'hero-burst', half: 'top' } }],
  }),
  table('push-choice', 'Your turn', 'Where does the push end?', 'The attack hit; the hound may be pushed two hexes and the table picks where it lands.', {
    source: { fixture: 'zoo/hero-forces' }, monsters: 'run', ui: { actor: 'rope' },
    steps: [solo, { choose: { rope: ['hero-shove', 'hero-hook'] } }, { endTurnsUntil: 'rope' }, { use: { card: 'hero-shove', half: 'top' } },
      { hero: { kind: 'attack', targets: ['hound-2'] } }],
  }),
  table('monster-tie', 'Monsters', 'A monster turn paused on a tie', 'The hound could step to either of two hexes; it waits for the table to choose.', {
    source: { fixture: 'zoo/monster-tie' }, monsters: 'run', 
    steps: [solo, { choose: 'first' }, { endTurns: 2 }, { engine: true }],
  }),
  table('monster-mid-turn', 'Monsters', 'A monster group in the middle of its turn', 'The elite hound has planned its route and waits; Next figure plays it, one figure at a time.', {
    source: { fixture: 'zoo/monster-round' }, monsters: 'step', 
    steps: [solo, { choose: 'first' }, { endTurns: 3 }, { engineSteps: 1 }],
  }),
  table('resolve-by-hand', 'Monsters', 'A card the engine hands to the table', 'The engine could not play this ability card, so it lists the lines and waits for you.', {
    source: { fixture: 'zoo/monster-round' }, monsters: 'run', 
    steps: [solo, { choose: 'first' }, { endTurns: 3 },
      { action: { type: 'monster', step: { kind: 'manual', lines: ['Move 3, then attack 2.', 'The engine does not read this line; play it with the figures below.'] } } }],
  }),
  table('exhausted-hero', 'Rest and exhaustion', 'A hero with no cards left to play', 'Round 2 begins and the Ember Scribe, with one card and one discard, cannot play or rest: exhausted.', {
    source: { fixture: 'zoo/exhaustion' }, monsters: 'run', 
    steps: [solo, { action: { type: 'gm', edit: { kind: 'end-round' }, reason: 'the first round is played' } }],
  }),
  table('long-rest', 'Rest and exhaustion', 'A long rest', 'The Monk rested instead of choosing cards; now the table asks which discard to lose.', {
    source: { fixture: 'zoo/long-rest' }, monsters: 'run', ui: { actor: 'monk' },
    steps: [solo, { choose: { monk: 'rest' } }, { endTurnsUntil: 'monk' }],
  }),
  table('door-reveal', 'Exploring', 'A door opens on a new room', 'The Ropewright just stepped onto the door: room B and its two crawlers are on the board.', {
    source: { fixture: 'zoo/door-and-reveal' }, monsters: 'off', ui: { actor: 'rope' },
    steps: [solo, { action: { type: 'move', figure: 'rope', hex: hex(4, 1) } }],
  }),
  table('scenario-won', 'Endings', 'The scenario is won', 'The last hound fell; the result banner and the end-of-scenario tools show.', {
    source: { fixtureInline: { ...bundledFixture('zoo/monster-tie')!, win: ['Kill all enemies'] } }, monsters: 'run', 
    steps: [solo, { choose: 'first' }, { endTurnsUntil: 'rope' }, { action: { type: 'attack', attacker: 'rope', target: 'hound-1', value: 9 } }],
  }),
  table('scenario-lost', 'Endings', 'The scenario is lost', 'Both heroes are down.', {
    source: { fixtureInline: { ...bundledFixture('zoo/monster-tie')!, win: ['Kill all enemies'] } }, monsters: 'run', 
    steps: [solo, { action: { type: 'hp', figure: 'rope', delta: -99, reason: 'bench' } }, { action: { type: 'hp', figure: 'scribe', delta: -99, reason: 'bench' } }],
  }),

  // ---- session states ----------------------------------------------------------------------------------------------
  session('host-invite', 'Hosting and joining', 'Hosting a new table', 'A fresh online table: the seat links appear once the host has an identity on the network.', {
    scenario: 'host-invite', table: { source: { fixture: 'zoo/push-into-trap' }, steps: [], monsters: 'run' }, net: { mode: 'slow' },
  }),
  session('guest-joins', 'Hosting and joining', 'A guest joining', 'Seat 2 opens its invitation; the host answers slowly.', {
    scenario: 'guest-joins', table: { source: { fixture: 'zoo/push-into-trap' }, steps: [], monsters: 'run' }, net: { mode: 'slow' },
  }),
  session('wrong-code', 'Hosting and joining', 'A wrong invitation code', 'The link is not an invitation at all.', {
    scenario: 'wrong-code', net: { mode: 'normal' },
  }),
  session('expired-invite', 'Hosting and joining', 'An expired invitation', 'A well-formed invitation from a table that has since been replaced.', {
    scenario: 'expired-invite', table: { source: { fixture: 'zoo/push-into-trap' }, steps: [], monsters: 'run' }, net: { mode: 'normal' },
  }),
  session('host-drops', 'When the network misbehaves', 'The host drops and the guest reconnects', 'Four seconds in the host disappears for five seconds, then comes back.', {
    scenario: 'host-drops', table: midRound, net: { mode: 'normal', script: hostDrops },
  }),
  session('host-silent', 'When the network misbehaves', 'The host goes quiet without closing', 'Three seconds in the host stops answering; the guest should say so within seconds, then recover at fourteen.', {
    scenario: 'host-silent', table: midRound, net: { mode: 'normal', script: hostSilent },
  }),
  session('seat-reopened', 'When the network misbehaves', 'A seat reopened while the old tab lingers', 'Three seconds in a second tab takes the same seat; the first is told.', {
    scenario: 'seat-reopened', table: midRound, net: { mode: 'normal' },
  }),
  session('saved-table', 'Saved tables', 'Loading a saved table', 'A table two characters into a round, opened from this browser’s storage.', {
    scenario: 'saved-table', table: { source: { fixture: 'zoo/monster-round' }, steps: [{ choose: 'first' }, { endTurnsUntil: 'scribe' }], monsters: 'run' }, net: { mode: 'normal' },
  }),
  session('old-save', 'Saved tables', 'A saved table from an older version', 'Saved before monsters and characters played themselves: the setup lacks those fields.', {
    scenario: 'old-save', table: { source: { fixture: 'zoo/monster-round' }, steps: [{ action: { type: 'claim', hero: 'rope', seat: 0 } }, { choose: 'first' }] }, net: { mode: 'normal' },
  }),
  session('unreplayable-save', 'Saved tables', 'A saved table that no longer replays', 'One command in the journal is refused by today’s engine.', {
    scenario: 'unreplayable-save', table: { source: { fixture: 'zoo/monster-round' }, steps: [solo] }, net: { mode: 'normal' },
  }),
  session('missing-import', 'Saved tables', 'A scenario whose private import is missing', 'No game files here: the lobby explains what to run.', {
    scenario: 'missing-import', net: { mode: 'normal' },
  }),
];

export const benchState = (id: string) => benchStates.find(s => s.id === id);
