// A compact, structured reading of journal events. The saved journal keeps its
// human-readable text; this adds presentation details without changing it.
import type { Draw } from './rules';

export interface JournalDetails {
  /** Existing game icons that summarise what happened in this entry. */
  icons: string[];
  /** Modifier cards exposed by this entry's attack, in flip order. */
  flips: { card: string; chosen: boolean }[];
}

const conditions = ['poison', 'wound', 'stun', 'muddle', 'immobilize', 'disarm', 'strengthen', 'invisible', 'curse', 'bless', 'ward', 'brittle', 'bane', 'regenerate', 'impair', 'infect'];
const elements = ['fire', 'ice', 'air', 'earth', 'light', 'dark'];

/**
 * Turns an event's plain-language account into its small visual index. This is
 * deliberately derived from the event, so older saved journals gain the same
 * readable log without a migration.
 */
export function journalDetails(text: string, draw: Draw | null): JournalDetails {
  const words = text.toLowerCase();
  const icons: string[] = [];
  const add = (icon: string) => { if (!icons.includes(icon)) icons.push(icon); };

  if (/\battack(?:s|ed)?\b/.test(words)) add('attack');
  if (/\bpushed\b/.test(words)) add('push');
  else if (/\bpulled\b/.test(words)) add('pull');
  else if (/\bmoves?\b/.test(words)) add('move');
  if (/\bheals?\b/.test(words)) add('heal');
  // The rules write conditions and elements in small letters; a capital is a name (Earth Demon, Stun Shot, Shield Bash).
  if (/\bshield\b|\bShield \d/.test(text)) add('shield');
  if (/\bretaliat/.test(words)) add('retaliate');
  if (/\b(?:loot|coins?)\b/.test(words)) add('loot');
  if (/\b(?:gains?|loses?) \d+ xp\b/.test(words)) add('xp');
  if (/\b(?:short|long) rests?\b|\bcard is lost\b/.test(words)) add('discard');
  if (/\b(?:dies|dead|exhausted|is out of the round)\b/.test(words)) add('cross');
  for (const condition of conditions) if (new RegExp(`\\b${condition}(?:d|ed)?\\b`).test(text)) add(condition);
  for (const element of elements) if (new RegExp(`\\b${element}\\b`).test(text)) add(element);

  // `lastDraw` stays on the table until another attack replaces it. Associate
  // flips only with the event that actually reports that draw, not the later
  // move, choice, or end-turn entries that inherit the same state field.
  const flips = draw && text.includes(draw.text) ? draw.cards.map(card => ({ card, chosen: card === draw.chosen })) : [];
  if (flips.length) add('discard');
  return { icons, flips };
}
