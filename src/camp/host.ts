// The host's camp: owns the party (the campaign journal), the session (who plays whom, ready marks, the next
// scenario) and the step from camp to a table and back. The network layer (src/play/net.ts) carries its commands;
// the page (src/play/main.ts) supplies the three things only it can do: open a table, read its result, close it.
// No DOM; tests drive it headless over the bench's fake transport.
import { saveGame } from '../save';
import type { CampaignRules } from '../campaign/data';
import { randomItemPool, randomScenarioPool, startingGold } from '../campaign/progress';
import { equipProblems } from '../campaign/rules';
import { step, replayCampaign, type CampaignAction, type CampaignJournal, type Revision } from '../campaign/state';
import type { CampHooks, TableParts } from '../play/net';
import { playKey } from '../play/net';
import type { Content } from '../play/content';
import type { Action, Journal, PlayState, PlayView, Rules } from '../play/rules';
import { outcomeResult, type TableOutcome } from './result';
import { applySession, campKey, newSession, readSave, replaySession, type CampAction, type CampResult, type CampSave, type CampSession } from './state';
import { planOf, type StartPlan } from './table';
import { newCampaignKind, recruitDefaults, withUnlocks } from './new-campaign';
import { campView, gmView, type CampView } from './view';

/** A table the host runs, with the content and engine behind it (the page keeps them to save a moment). */
export type Table = TableParts<Action, PlayState, PlayView> & { content: Content; rules: Rules };
export interface CampDeps {
  room: string;
  edition: string;
  rules: CampaignRules;
  /** The party: loaded and saved by the page (the party page's journal, or the session's own for a bundled camp). */
  party: { load(): CampaignJournal; save(journal: CampaignJournal): void };
  hostName?: string;
  /** A fresh campaign made in camp: new characters get the rulebook's starting gold. */
  newCampaign?: boolean;
  /** Builds the table's journal for a plan, opens its content and replays it. Throws a message when it cannot. */
  openTable(plan: StartPlan, seed: number): Promise<{ table: Table; members: string[] }>;
  /** Reopens a table from its stored journal (a host that reloaded mid-scenario). */
  reopenTable(journal: Journal): Promise<Table>;
  /** The running table's result, or null while it is still being played. */
  outcome(): Omit<TableOutcome, 'scenario'> | null;
  /** The page lets go of the table. */
  closeTable(): void;
  limits?: string[];
}
/** What the network layer exposes to the camp once it exists. */
export interface CampNet { startTable(table: Table): void; endTable(): void; note(text: string): void; refresh(): void }

/** Campaign actions a player may send through the camp, and what each needs. */
const EDITS = new Set(['set-hand', 'tick-perk', 'untick-perk', 'equip', 'recruit', 'buy', 'sell', 'level-up', 'rename']);
/** The host's own corrections and file imports: nobody else may send them. */
const GM_EDITS = new Set(['gm-member', 'gm-campaign', 'add-member', 'gm-batch']);

export function openCamp(deps: CampDeps) {
  const { room, rules } = deps;
  let net: CampNet | null = null;
  let journal = deps.party.load();
  let history: Revision[] = replayCampaign(journal, rules);
  const stored = readSave(localStorage.getItem(campKey(room)));
  let save: CampSave = stored ?? { version: 1, base: newSession(deps.hostName), commands: [] };
  const state = () => history[history.length - 1].state;
  const ctx = () => ({
    members: state().members.filter(m => !m.retired).map(m => m.id),
    names: { ...Object.fromEntries(state().members.map(m => [m.id, m.name])), ...Object.fromEntries([...rules.scenarios]) },
  });
  let session: CampSession = replaySession(save, ctx());
  if (!stored) persist();
  let cache: { revision: number; view: CampView; gm?: CampView } | null = null;
  const revision = () => save.commands.length + history.length;
  /** The running table's members in hero order, kept for the result. */
  let tableMembers: string[] = session.table?.members ?? [];

  function persist() { saveGame(campKey(room), save); }
  function commit(seat: number, action: CampAction) {
    const { session: next, event } = applySession(session, seat, action, ctx());
    save = { ...save, commands: [...save.commands, { id: crypto.randomUUID(), seat, action }] };
    session = next;
    persist();
    cache = null;
    return event;
  }
  function stepCampaign(seat: number, action: CampaignAction) {
    const next = step(history, { id: crypto.randomUUID(), seat, revision: history.length - 1, action }, rules);
    journal = { ...journal, commands: [...journal.commands, { id: crypto.randomUUID(), seat, revision: history.length - 1, action }] };
    history = [...history, next];
    deps.party.save(journal);
    cache = null;
    return next.event;
  }

  /** A seat's change to a character: its owner or the host, in camp, within the campaign's own rules. */
  function edit(seat: number, action: CampaignAction) {
    if (session.phase !== 'camp') throw Error('The party is at a table. Edit characters in camp.');
    if (GM_EDITS.has(action.type)) {
      if (seat !== 0) throw Error('Only the host can make GM edits.');
      const line = stepCampaign(seat, action).split('\n')[0];
      if (line) net?.note(line);
      return;
    }
    if (!EDITS.has(action.type)) throw Error('That change is not available from camp.');
    if (action.type === 'recruit') {
      const name = session.players[String(seat)];
      const event = stepCampaign(seat, deps.newCampaign ? recruitDefaults(state(), rules, { ...action, ...(name ? { player: name } : {}) }, newCampaignKind(deps.edition)) : { ...action, ...(name ? { player: name } : {}) });
      net?.note(event);
      return;
    }
    const id = (action as { member: string }).member;
    const m = state().members.find(x => x.id === id);
    if (!m || m.retired) throw Error('Unknown character.');
    if (seat !== 0 && session.assign[id] !== seat) throw Error(`Only ${session.players[String(session.assign[id] ?? '')] ?? 'the player who holds this character'} or the host can change ${m.name}.`);
    if (action.type === 'equip' && action.on) {
      const item = rules.items.get(action.item);
      const next = [...m.equipped.filter(x => x !== action.item), action.item].map(x => rules.items.get(x)).filter((i): i is NonNullable<typeof i> => !!i);
      const problems = equipProblems(next, m.level);
      if (item && problems.length) throw Error(problems[0]);
    }
    // The shop's prices are the rules' own: a seat never names one.
    if (action.type === 'buy' || action.type === 'sell') { stepCampaign(seat, { type: action.type, member: action.member, item: action.item }); return; }
    const line = stepCampaign(seat, action);
    // A character's big moments are for the whole table to see.
    if ((action.type === 'level-up' || action.type === 'rename') && line) net?.note(line);
  }

  async function start(seat: number, action: CampAction) {
    // Checks first (who may start, whether everyone is ready), then opens the table, and only then moves the session.
    const preview = applySession(session, seat, action, ctx()).session;
    const plan = planOf(preview);
    const opened = await deps.openTable(plan, crypto.getRandomValues(new Uint32Array(1))[0]);
    tableMembers = opened.members;
    const event = commit(seat, action);
    net?.startTable(opened.table);
    net?.note(event);
  }

  function back(seat: number) {
    if (session.phase !== 'table') throw Error('The party is already in camp.');
    const raw = deps.outcome();
    const scenario = session.table?.scenario ?? '';
    const out: TableOutcome | null = raw && { ...raw, scenario, title: rules.scenarioTitle(scenario) ?? raw.title };
    if (!out && seat !== 0) throw Error('The scenario is not over. Only the host can leave it early.');
    const names = Object.fromEntries(state().members.map(m => [m.id, m.name]));
    let result: CampResult = { scenario: session.table?.scenario ?? '', title: rules.scenarioTitle(session.table?.scenario ?? '') ?? 'the scenario', success: false, level: 1, members: [] };
    let notes = '';
    if (out) {
      const built = outcomeResult(out, tableMembers, names, rules);
      result = built.result;
      const record = withUnlocks(built.record, rules);
      // Resolve each random draw once, at the host. Journal replay uses the chosen IDs.
      const collected = new Set(state().treasures ?? []);
      const drawn = new Set<string>();
      const draw = (pool: string[]) => {
        const remaining = pool.filter(id => !drawn.has(id));
        const id = remaining[Math.floor(Math.random() * remaining.length)];
        if (id) drawn.add(id);
        return id;
      };
      record.treasures = (record.treasures ?? []).filter(t => {
        if (collected.has(t.treasure)) return false;
        collected.add(t.treasure);
        return true;
      }).map(t => {
        const reward = rules.progress?.treasures[Number(t.treasure) - 1] ?? '';
        if (/randomScenario/.test(reward)) return { ...t, scenario: draw(randomScenarioPool(state(), rules)) };
        if (/randomItem(Design|Blueprint)/.test(reward)) return { ...t, item: draw(randomItemPool(state(), rules, /Blueprint/.test(reward))) };
        return t;
      });
      try { result = { ...result, campaignEvent: stepCampaign(seat, record) }; } catch (error) {
        // A treasure the campaign cannot place must not lose the experience and gold: record without it.
        try { result = { ...result, campaignEvent: stepCampaign(seat, { ...record, treasures: [] }) }; notes = ` Treasures were not recorded (${(error as Error).message})`; }
        catch (second) { notes = ` The results could not be recorded in the campaign (${(second as Error).message})`; }
      }
    }
    const event = commit(seat, { type: 'return', result });
    net?.endTable();
    deps.closeTable();
    net?.note(event + notes);
  }

  const hooks: CampHooks<CampView> = {
    view(seat) {
      const r = revision();
      if (!cache || cache.revision !== r) {
        const kind = deps.newCampaign ? newCampaignKind(deps.edition) : undefined;
        const view = campView(state(), rules, session, r, { edition: deps.edition, limits: deps.limits, startingGold: kind ? startingGold(state(), rules.ruleset) : 0 });
        if (kind) view.classes = view.classes.filter(c => kind.startingClasses.includes(c.id));
        cache = { revision: r, view };
      }
      // The host's copy carries what its corrections need (every card, every item); a guest's does not.
      if (seat === 0) return (cache.gm ??= { ...cache.view, gm: gmView(state(), rules) });
      return cache.view;
    },
    async apply(seat, raw) {
      const action = raw as CampAction;
      if (!action || typeof action !== 'object' || typeof action.type !== 'string') throw Error('Unknown camp command.');
      if (action.type === 'edit') { edit(seat, action.action as CampaignAction); return; }
      if (action.type === 'start') { await start(seat, action); return; }
      if (action.type === 'return') { back(seat); return; }
      if (action.type === 'join') throw Error('Names come with the join.');
      const event = commit(seat, action);
      if (action.type === 'assign' && event) net?.note(event);
    },
    joined(seat, name) { commit(seat, { type: 'join', name }); },
    /** The host removed a player: their characters go back to the bench. */
    removed(seat) { try { commit(0, { type: 'remove-player', player: seat }); } catch { /* already gone */ } },
    names() {
      const out: Record<number, string> = {};
      for (const [seat, name] of Object.entries(session.players)) if (seat !== '0') out[Number(seat)] = name;
      return out;
    },
  };

  return {
    hooks,
    attach(connection: CampNet) { net = connection; },
    get session() { return session; },
    get campaign() { return state(); },
    get history() { return history; },
    hostName: () => session.players['0'] ?? 'Host',
    setHostName(name: string) { commit(0, { type: 'join', name }); },
    /** A host that reloaded: the table it was running, if the session was at one. Falls back to camp when the journal is gone. */
    async resume(): Promise<Table | undefined> {
      if (session.phase !== 'table') return undefined;
      const raw = localStorage.getItem(playKey(room));
      try {
        if (!raw) throw Error('no table');
        const table = await deps.reopenTable(JSON.parse(raw) as Journal);
        tableMembers = session.table?.members ?? [];
        return table;
      } catch {
        // The table cannot be reopened: the party goes back to camp rather than sit at a table that is not there.
        commit(0, { type: 'return', result: { scenario: session.table?.scenario ?? '', title: 'the scenario', success: false, level: 1, members: [] } });
        return undefined;
      }
    },
  };
}
export type Camp = ReturnType<typeof openCamp>;
