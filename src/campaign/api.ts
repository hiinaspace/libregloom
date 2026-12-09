// What the scenario table needs from the campaign: the active party with
// its chosen hand, max HP, attack modifier deck and equipped items.
//
//   import { loadParty } from './campaign/api';
//   const party = await loadParty();   // null when no campaign exists yet
//
// It reads this browser's campaign journal (the party page's state) and,
// when there is none, seeds one from the Digital import without saving it.
import type { ImportedCard, ImportedItem } from '../import/digital';
import { buildRules, fetchImport, type CampaignRules, type ImportFiles } from './data';
import { maxHp } from './rules';
import { replayCampaign, seedFromImport, type CampaignJournal, type CampaignState } from './state';
import { loadJournal } from './store';

export interface PartyLoadoutMember {
  id: string; name: string; classId: string; className: string; level: number; xp: number; gold: number;
  maxHp: number; handSize: number;
  /** The hand chosen on the party page, as card records. */
  hand: ImportedCard[];
  /** Attack modifier card IDs after perks (see modifiers.json for labels). */
  modifierDeck: string[];
  modifierLabels: string[];
  /** Enhancement stickers on this character's cards. */
  enhancements: import('./outpost').Enhancement[];
  ignoreScenarioEffects: boolean; ignoreItemEffects: boolean;
  items: ImportedItem[];
  /** Rule problems the table may want to show (hand size, locked perks). */
  problems: string[];
}
export interface PartyLoadout { campaign: string; revision: number; prosperityXp: number; reputation: number; members: PartyLoadoutMember[] }

export function partyLoadout(state: CampaignState, rules: CampaignRules, revision = 0): PartyLoadout {
  return {
    campaign: state.name, revision, prosperityXp: state.prosperityXp, reputation: state.reputation,
    members: state.members.filter(m => m.active && !m.retired).map(m => {
      const cls = rules.classes.get(m.classId);
      const deck = rules.deckFor(m.classId, m.perks);
      const hand = m.hand.map(id => rules.cards.get(id)).filter((c): c is ImportedCard => !!c);
      const problems = [...deck.problems];
      if (cls && hand.length !== cls.handSize) problems.push(`${m.name} has ${hand.length} of ${cls.handSize} cards in hand.`);
      return {
        id: m.id, name: m.name, classId: m.classId, className: rules.className(m.classId), level: m.level, xp: m.xp, gold: m.gold,
        maxHp: cls ? maxHp(cls, m.level) : 0, handSize: cls?.handSize ?? 0, hand,
        modifierDeck: deck.cards, modifierLabels: deck.cards.map(id => rules.modifiers.get(id)?.label ?? id),
        enhancements: m.enhancements ?? [],
        ignoreScenarioEffects: deck.ignoreScenarioEffects, ignoreItemEffects: deck.ignoreItemEffects,
        items: m.equipped.map(id => rules.items.get(id)).filter((i): i is ImportedItem => !!i),
        problems,
      };
    }),
  };
}

/** The current party for the table. Pass `files` to skip fetching the import. */
export async function loadParty(options: { files?: ImportFiles; journal?: CampaignJournal | null } = {}): Promise<PartyLoadout | null> {
  const files = options.files ?? await fetchImport();
  const rules = buildRules(files);
  const journal = options.journal !== undefined ? options.journal : loadJournal();
  if (journal) {
    const history = replayCampaign(journal, rules);
    return partyLoadout(history[history.length - 1].state, rules, history.length - 1);
  }
  if (!files.party) return null;
  return partyLoadout(seedFromImport(files.party, files.campaign, files.importedAt), rules);
}
