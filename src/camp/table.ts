// From camp to table: the journal a scenario starts from, built from the characters the party assigned. The seats
// follow the assignments through ordinary `claim` commands at the head of the journal, so a replay seats everyone the
// same way and nothing about party control changes at the table. No DOM.
import type { CampaignRules } from '../campaign/data';
import { partyLoadout } from '../campaign/api';
import type { CampaignState } from '../campaign/state';
import { fixtureJournal } from '../engine/table';
import type { Fixture } from '../engine/fixture';
import type { Action, Journal, SeatMember } from '../play/rules';
import type { CampSession } from './state';

/** What the table needs to open: the scenario, and the characters with the seat each is assigned to, in table order. */
export interface StartPlan { scenario: string; members: string[]; assign: Record<string, number> }

export const planOf = (s: CampSession): StartPlan => {
  if (!s.table) throw Error('No table is starting.');
  return { scenario: s.table.scenario, members: [...s.table.members], assign: { ...s.table.assign } };
};

/** The campaign's characters as the table seats them (hand, equipped items, modifier deck after perks). */
export function seatMembers(state: CampaignState, rules: CampaignRules, ids: string[]): SeatMember[] {
  // partyLoadout lists the active, unretired characters; the chosen ones are made active on a copy, whatever the party page says.
  const copy: CampaignState = { ...state, members: state.members.map(m => ({ ...m, active: ids.includes(m.id), retired: false })) };
  const loadout = partyLoadout(copy, rules).members;
  return ids.map(id => {
    const m = loadout.find(x => x.id === id);
    if (!m) throw Error('Unknown character.');
    return {
      campaignId: m.id, classId: m.classId, name: m.name, level: m.level, xp: m.xp, gold: m.gold, ownedCards: [], perks: [],
      handCards: m.hand.map(c => c.id), items: m.items.map(i => i.id), maxHp: m.maxHp, modifiers: m.modifierLabels, enhancements: m.enhancements,
    } satisfies SeatMember;
  });
}

const claim = (hero: string, seat: number, i: number): Journal['commands'][number] =>
  ({ id: `camp-claim-${i}`, revision: i, seat: 0, action: { type: 'claim', hero, seat, keep: true } as Action });

/** An imported scenario with the party's characters; hero `h<i>` is `plan.members[i]`. */
export function importedJournal(plan: StartPlan, members: SeatMember[], edition: string, seed: number): Journal {
  return {
    seed, setup: { scenario: plan.scenario, members, edition, monsters: 'run', heroes: 'auto', negate: true },
    commands: plan.members.map((id, i) => claim(`h${i}`, plan.assign[id], i)),
  };
}

/**
 * A bundled encounter brings its own heroes: the first assigned character plays the first hero, and so on. Heroes
 * nobody was assigned stay with the host. Returns the journal and the characters that took a hero, in hero order.
 */
export function fixtureBundle(plan: StartPlan, fixture: Fixture, seed: number): { journal: Journal; members: string[] } {
  const heroes = fixture.figures.filter(f => f.kind === 'hero').map(f => f.id);
  const journal = fixtureJournal(fixture, seed);
  const members = plan.members.slice(0, heroes.length);
  journal.commands.push({ id: 'camp-claim-all', revision: 0, seat: 0, action: { type: 'claim-all', seat: 0 } as Action });
  members.forEach((id, i) => journal.commands.push(claim(heroes[i], plan.assign[id], i + 1)));
  return { journal, members };
}
