// Which edition's flags the AI (monsters, and the sight and movement rules heroes share) follows on a table.
import type { Content } from '../play/content';
import type { AiRuleSetId } from './fixture';

/** The rule set the monster AI follows on this table: Digital and first-edition imports use the Gloomhaven flags, Jaws of the Lion its own. */
export function aiRulesFor(content: Content): AiRuleSetId {
  switch (content.ruleset) {
    case 'jotl': return 'jotl';
    case 'gh2e': return 'gh2e';
    case 'fh': case 'cs': case 'fc': case 'toa': return 'fh';
    default: return /jotl/i.test(content.scenario.id) ? 'jotl' : 'gh';
  }
}
