// Party page panels for the campaign sheet: tracks, classes, sections, treasures, events and
// Frosthaven's extras, and on each character sheet the personal quest, battle goal, masteries
// and retirement. Random draws happen here and travel in the command (see progress.ts).
import type { CampaignRules } from './data';
import type { CampaignAction, CampaignState, Member } from './state';
import { eventText, newOutpost, title } from './outpost';
import {
  availableQuests, classUnlocked, factionMax, personalQuest, prosperityChecks, prosperityLevelOf, questDone, questName, questPart,
  randomItemPool, randomScenarioPool, requirementTarget, tracksClasses, treasureText,
} from './progress';

type Child = Node | string | null | undefined | false;
export interface Ctx {
  h: <K extends keyof HTMLElementTagNameMap>(tag: K, props?: Partial<Record<string, unknown>>, ...children: Child[]) => HTMLElementTagNameMap[K];
  submit: (action: CampaignAction) => void;
  rules: CampaignRules;
  state: CampaignState;
  say: (text: string, error?: boolean) => void;
}

const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const shuffle = <T>(xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function pm(c: Ctx, label: string, act: (d: number) => void, aria: string) {
  const { h } = c;
  return h('span', { class: 'pm' },
    h('button', { type: 'button', class: 'quiet', 'aria-label': `${aria} −1`, onclick: () => act(-1) }, '−'), label,
    h('button', { type: 'button', class: 'quiet', 'aria-label': `${aria} +1`, onclick: () => act(1) }, '+'));
}

// ---- campaign sheet ------------------------------------------------------------------

export function campaignSheet(c: Ctx): HTMLElement[] {
  const { h, rules, state: s, submit } = c;
  const data = rules.progress;
  if (!data) return [];
  const gh2e = rules.ruleset === 'gh2e';
  const fh = rules.ruleset === 'fh';
  const o = s.outpost ?? newOutpost(rules.outpost);
  const parts: HTMLElement[] = [h('h2', {}, 'Campaign sheet')];

  // Tracks.
  const checks = prosperityChecks(s, rules.ruleset);
  parts.push(h('p', { class: 'tracks' },
    pm(c, ` Prosperity ${prosperityLevelOf(s, rules.ruleset)} (${checks} ✓${checks !== s.prosperityXp ? `, ${s.prosperityXp} marked` : ''}) `, d => submit({ type: 'party-track', field: 'prosperity', delta: d }), 'Prosperity'),
    rules.ruleset === 'gh' ? pm(c, ` Reputation ${s.reputation} `, d => submit({ type: 'party-track', field: 'reputation', delta: d }), 'Reputation') : null,
    !fh ? pm(c, ` Inspiration ${o.inspiration} `, d => submit({ type: 'outpost', field: 'inspiration', delta: d }), 'Inspiration') : null,
    gh2e ? pm(c, ` Imbuement ${s.imbuement ?? 0} `, d => submit({ type: 'party-track', field: 'imbuement', delta: d }), 'Imbuement') : null,
    gh2e ? h('span', {}, ` Great Oak ${s.donations} `) : null));
  if (gh2e && data.campaign?.factions?.length) {
    parts.push(h('p', { class: 'tracks' }, ...data.campaign.factions.map(f =>
      pm(c, ` ${data.labels.factions[f] ?? title(f)} ${s.factions?.[f] ?? 0} / ${factionMax(s, f)} `, d => submit({ type: 'faction', faction: f, delta: d }), `${f} reputation`))));
  }

  // Classes.
  if (tracksClasses(rules)) {
    const classes = [...rules.classes.values()].sort((a, b) => a.name.localeCompare(b.name));
    const old = !s.unlockedClasses;
    parts.push(h('details', {}, h('summary', {}, `Classes (${classes.filter(x => classUnlocked(s, rules, x.id)).length} of ${classes.length} open)`),
      old ? h('p', { class: 'muted' }, 'This campaign predates class unlocks, so every class is open. Lock one to start tracking.') : null,
      h('ul', { class: 'class-list' }, ...classes.map(cls => {
        const open = classUnlocked(s, rules, cls.id);
        return h('li', {}, `${cls.name} `, cls.locked ? h('button', { type: 'button', class: 'quiet', onclick: () => submit({ type: 'unlock-class', classId: cls.id, locked: open }) }, open ? 'Lock' : 'Unlock') : h('small', { class: 'muted' }, 'starting class'));
      }))));
  }

  // Sections.
  const read = s.sectionsRead ?? [];
  const sectionInput = h('input', { list: 'section-options', placeholder: 'Section, e.g. 62.3', 'aria-label': 'Section to read', size: '12' }) as HTMLInputElement;
  const options = h('datalist', { id: 'section-options' }, ...[...data.sections.values()].filter(x => !x.parent).map(x => h('option', { value: x.index }, x.title ?? '')));
  parts.push(h('details', {}, h('summary', {}, `Campaign sections (${read.length} read)`),
    h('p', { class: 'muted' }, gh2e ? 'Prosperity, imbuement and faction tracks read their sections automatically. Read others here when the book says so; their rewards are applied.' : 'Read a section when the book says so; its rewards are applied.'),
    h('form', { class: 'row', onsubmit: (e: Event) => { e.preventDefault(); if (sectionInput.value.trim()) submit({ type: 'read-section', section: sectionInput.value.trim() }); } },
      sectionInput, options, h('button', { type: 'submit' }, 'Read section')),
    read.length ? h('p', {}, read.map(id => `${id}${data.sections.get(id)?.title ? ` ${data.sections.get(id)!.title}` : ''}`).join(' · ')) : null));

  // Treasures.
  if (data.treasures.length) {
    const party = s.members.filter(m => m.active && !m.retired);
    const num = h('input', { type: 'number', min: '1', max: String(data.treasures.length), 'aria-label': 'Treasure number', style: 'width:5em' }) as HTMLInputElement;
    const who = h('select', { 'aria-label': 'Looted by' }, ...party.map(m => h('option', { value: m.id }, m.name))) as HTMLSelectElement;
    const preview = h('small', { class: 'muted' });
    num.addEventListener('input', () => { preview.textContent = (s.treasures ?? []).includes(num.value) ? 'Already looted.' : treasureText(rules, num.value); });
    parts.push(h('details', {}, h('summary', {}, `Treasures (${(s.treasures ?? []).length} of ${data.treasures.length} looted)`),
      h('form', { class: 'row', onsubmit: (e: Event) => {
        e.preventDefault();
        const reward = data.treasures[Number(num.value) - 1] ?? '';
        submit({
          type: 'treasure', treasure: num.value, member: who.value,
          scenario: /randomScenario/.test(reward) ? pick(randomScenarioPool(s, rules)) : undefined,
          item: /randomItem(Design|Blueprint)/.test(reward) ? pick(randomItemPool(s, rules, /Blueprint/.test(reward))) : undefined,
        });
      } }, 'Treasure ', num, ' looted by ', who, h('button', { type: 'submit', disabled: !party.length }, 'Loot')), preview,
      (s.treasures ?? []).length ? h('p', { class: 'muted' }, `Looted: ${(s.treasures ?? []).join(', ')}`) : null));
  }

  // GH2E city and road events (Frosthaven's are in the outpost panel).
  if (!rules.outpost?.buildings.length && Object.keys(o.decks).length) parts.push(eventSection(c, o.decks));

  // Frosthaven extras.
  if (fh) parts.push(...frosthavenExtras(c));
  return parts;
}

function eventSection(c: Ctx, decks: Record<string, string[]>) {
  const { h, rules, submit } = c;
  const data = rules.outpost!;
  const names = Object.keys(decks);
  const deckPick = h('select', { 'aria-label': 'Event deck' }, ...names.map(d => h('option', { value: d }, `${title(d)} (${decks[d].length})`))) as HTMLSelectElement;
  const box = h('div', { class: 'event-box' });
  const draw = () => {
    const deck = decks[deckPick.value] ?? [];
    if (!deck.length) { box.replaceChildren(h('p', { class: 'muted' }, 'That deck is empty.')); return; }
    const card = data.events.find(e => e.cardId === pick(deck));
    if (!card) return;
    box.replaceChildren(
      h('h4', {}, `Event ${card.cardId}`), h('p', {}, eventText(data, card.narrative)),
      ...(card.options ?? []).map(opt => h('div', { class: 'event-option' },
        h('p', {}, h('strong', {}, `${opt.label}: `), eventText(data, opt.narrative)),
        ...(opt.outcomes ?? []).map((out, i) => h('div', { class: 'event-outcome' },
          h('p', {}, out.condition && out.condition.type !== 'otherwise' ? `If ${out.condition.type} ${(out.condition.values ?? []).join(', ')}: ` : '', eventText(data, out.narrative)),
          h('button', { type: 'button', onclick: () => { submit({ type: 'event', deck: deckPick.value, card: card.cardId, option: opt.label, outcome: i }); box.replaceChildren(); } },
            `Resolve ${opt.label}${(opt.outcomes ?? []).length > 1 ? ` · outcome ${i + 1}` : ''}`))))));
  };
  return h('details', {}, h('summary', {}, 'City and road events'),
    h('p', { class: 'muted' }, 'Draw a road event before each scenario and a city event when you return to Gloomhaven.'),
    h('p', {}, deckPick, h('button', { type: 'button', onclick: draw }, 'Draw an event')), box);
}

function frosthavenExtras(c: Ctx): HTMLElement[] {
  const { h, rules, state: s, submit } = c;
  const data = rules.progress!;
  const L = data.labels;
  const out: HTMLElement[] = [];
  if (data.pets.length) {
    const have = new Set(s.pets ?? []);
    out.push(h('details', {}, h('summary', {}, `Pets (${have.size} of ${data.pets.length} in the stable)`),
      h('ul', {}, ...data.pets.map(p => {
        const label = L.pets[`fh-${p.id}`];
        return h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: have.has(p.id), onchange: (e: Event) => submit({ type: 'pet', pet: p.id, on: (e.target as HTMLInputElement).checked }) }),
          ` ${label?.name ?? `Pet ${p.id}`}`), label?.parts.length ? h('small', { class: 'muted' }, ` ${label.parts.join(' ')}`) : null);
      }))));
  }
  if (data.trials.length) {
    const t = s.trials ?? { next: 0, passed: [] };
    out.push(h('details', {}, h('summary', {}, `Trials (${t.passed.length} of ${data.trials.length} passed, ${data.trials.length - t.next} left in the deck)`),
      h('p', { class: 'muted' }, 'With the Hall of Revelry, each character draws a trial on their sheet.'),
      t.passed.length ? h('p', { class: 'muted' }, `Passed: ${t.passed.map(id => L.trials[String(id)]?.name ?? id).join(', ')}`) : null));
  }
  if (data.challenges.length) {
    const ch = s.challenges ?? { active: [], done: [] };
    const left = data.challenges.filter(x => !ch.active.includes(x.cardId) && !ch.done.includes(x.cardId));
    const drawn = h('div', {});
    const draw = () => {
      drawn.replaceChildren(...shuffle(left).slice(0, 2).map(x => {
        const label = L.challenges[String(x.cardId)];
        return h('p', {}, h('strong', {}, label?.name ?? x.cardId), ` ${label?.text ?? ''} `,
          h('button', { type: 'button', onclick: () => submit({ type: 'challenge', challenge: x.cardId, state: 'active' }) }, 'Keep'));
      }));
    };
    out.push(h('details', {}, h('summary', {}, `Challenges (${ch.done.length} of ${data.challenges.length} done)`),
      h('p', { class: 'muted' }, 'The town hall draws one (level 1) or two challenges per outpost phase; keep up to one.'),
      ...ch.active.map(id => h('p', {}, h('strong', {}, L.challenges[String(id)]?.name ?? id), ` ${L.challenges[String(id)]?.text ?? ''} `,
        h('button', { type: 'button', onclick: () => submit({ type: 'challenge', challenge: id, state: 'done' }) }, 'Completed'),
        h('button', { type: 'button', class: 'quiet', onclick: () => submit({ type: 'challenge', challenge: id, state: null }) }, 'Return'))),
      h('button', { type: 'button', disabled: !left.length, onclick: draw }, 'Draw challenges'), drawn));
  }
  if (data.favors.length) {
    out.push(h('details', {}, h('summary', {}, 'Favors'),
      h('ul', {}, ...data.favors.map(f => h('li', {},
        pm(c, ` ${L.favors[f.name]?.name ?? title(f.name)} ×${s.favors?.[f.name] ?? 0} `, d => submit({ type: 'favor', favor: f.name, delta: d }), `${f.name} favor`),
        h('small', { class: 'muted' }, ` ${L.favors[f.name]?.text ?? ''} (${f.points} point${f.points > 1 ? 's' : ''})`))))));
  }
  return out;
}

// ---- character sheet --------------------------------------------------------------

export function characterProgress(c: Ctx, m: Member): HTMLElement | null {
  const { h, rules, state: s, submit } = c;
  const data = rules.progress;
  if (!data) return null;
  const sections: Child[] = [];

  // Personal quest.
  const quest = personalQuest(rules, m.personalQuest);
  if (quest) {
    const done = questDone(m, rules, s);
    sections.push(h('div', {}, h('h4', {}, `Personal quest: ${questName(rules, quest)}`),
      h('ul', {}, ...quest.requirements.map((req, i) => {
        const target = requirementTarget(req, s, rules.ruleset);
        const have = m.pqProgress?.[i] ?? 0;
        const blocked = (req.requires ?? []).some(r => (m.pqProgress?.[r - 1] ?? 0) < requirementTarget(quest.requirements[r - 1], s, rules.ruleset));
        if (req.hidden && blocked) return h('li', { class: 'muted' }, 'Hidden until the step before is done.');
        return h('li', {}, pm(c, ` ${questPart(rules, quest, i)}: ${have} / ${target} `, d => submit({ type: 'pq-progress', member: m.id, requirement: i, value: have + d }), questPart(rules, quest, i)));
      })),
      m.retired ? null : retireControls(c, m, done)));
  } else if (!m.retired) {
    const options = h('div', {});
    const draw = () => {
      const deck = availableQuests(s, rules);
      if (!deck.length) { options.replaceChildren(h('p', { class: 'muted' }, 'The personal quest deck is empty: this character may retire at 585 XP instead.')); return; }
      options.replaceChildren(...shuffle(deck).slice(0, 2).map(q => h('p', {}, h('strong', {}, questName(rules, q)), ` ${q.requirements.flatMap((r, i) => (r.hidden ? [] : [questPart(rules, q, i)])).join('; ')} `,
        h('button', { type: 'button', onclick: () => submit({ type: 'personal-quest', member: m.id, quest: q.cardId }) }, 'Keep'))));
    };
    sections.push(h('div', {}, h('h4', {}, 'Personal quest'),
      h('button', { type: 'button', onclick: draw }, 'Draw two personal quests'), options, retireControls(c, m, m.xp >= 585)));
  }

  // Battle goal for the next scenario: deal three, keep one.
  if (!m.retired && data.battleGoals.length) {
    const goalLabel = (id: string) => data.labels.battleGoals[id];
    const goal = m.battleGoal ? goalLabel(m.battleGoal) : undefined;
    const dealt = h('div', {});
    const deal = () => {
      const taken = new Set(s.members.flatMap(x => (x.battleGoal ? [x.battleGoal] : [])));
      const edition = data.battleGoals.filter(g => !taken.has(g.cardId) && goalLabel(g.cardId));
      dealt.replaceChildren(...shuffle(edition).slice(0, 3).map(g => h('p', {}, h('strong', {}, goalLabel(g.cardId)!.name), ` (${g.checks ?? 1} ✓) ${goalLabel(g.cardId)!.text} `,
        h('button', { type: 'button', onclick: () => submit({ type: 'battle-goal', member: m.id, goal: g.cardId }) }, 'Keep'))));
    };
    sections.push(h('div', {}, h('h4', {}, 'Battle goal'),
      goal ? h('p', {}, h('strong', {}, goal.name), ` ${goal.text} `, h('button', { type: 'button', class: 'quiet', onclick: () => submit({ type: 'battle-goal', member: m.id, goal: null }) }, 'Clear'))
        : h('button', { type: 'button', onclick: deal }, 'Deal three battle goals'),
      dealt, h('small', { class: 'muted' }, 'Kept privately at the table; record the checkmarks with the scenario outcome.')));
  }

  // Frosthaven trial.
  if (!m.retired && data.trials.length && (s.outpost?.buildings['hall-of-revelry']?.level || m.trial !== undefined)) {
    const label = m.trial !== undefined ? data.labels.trials[String(m.trial)] : undefined;
    sections.push(h('div', {}, h('h4', {}, 'Trial'),
      label ? h('p', {}, h('strong', {}, label.name), ` ${label.text} `,
        h('button', { type: 'button', onclick: () => submit({ type: 'trial', member: m.id, passed: true }) }, 'Passed'),
        h('button', { type: 'button', class: 'quiet', onclick: () => submit({ type: 'trial', member: m.id, passed: false }) }, 'Set aside'))
        : h('button', { type: 'button', disabled: (s.trials?.next ?? 0) >= data.trials.length, onclick: () => submit({ type: 'trial', member: m.id }) }, 'Draw a trial')));
  }

  // Masteries.
  const cls = rules.classes.get(m.classId);
  if (cls?.masteries?.length) {
    sections.push(h('div', {}, h('h4', {}, 'Masteries'), ...cls.masteries.map((text, i) => h('label', { class: 'mastery' },
      h('input', { type: 'checkbox', checked: (m.masteries ?? []).includes(i), disabled: m.retired, onchange: (e: Event) => submit({ type: 'mastery', member: m.id, mastery: i, on: (e.target as HTMLInputElement).checked }) }),
      ` ${text}`))));
  }

  // Great Oak.
  if (!m.retired && (rules.ruleset === 'gh2e' || (rules.ruleset === 'fh' && s.outpost?.buildings.temple?.level) || rules.ruleset === 'gh')) {
    sections.push(h('div', {}, h('button', { type: 'button', disabled: !!m.donated || m.gold < 10, title: m.donated ? 'Once per City Phase' : '', onclick: () => submit({ type: 'donate', member: m.id }) },
      rules.ruleset === 'gh2e' ? 'Donate 10 gold to the Great Oak' : 'Donate to the temple')));
  }
  return h('section', { class: 'hud-panel progress-sheet' }, h('h3', {}, 'Quest & retirement'), ...sections);
}

function retireControls(c: Ctx, m: Member, ready: boolean) {
  const { h, rules, state: s, submit } = c;
  const o = s.outpost ?? newOutpost(rules.outpost);
  const cost = rules.ruleset === 'gh2e' ? 12 : rules.ruleset === 'fh' ? 15 : 0;
  const extra = h('div', {});
  const go = (extraQuest?: string) => {
    if (!confirm(`${m.name} retires: their items return to the supply and their gold is lost. Continue?`)) return;
    submit({ type: 'retire', member: m.id, extraQuest, scenario: pick(randomScenarioPool(s, rules)), item: pick(randomItemPool(s, rules, rules.ruleset === 'fh')) });
  };
  const offerExtra = () => {
    // Two quests from the unavailable deck (those the cards have not added yet); keep one.
    const all = rules.progress?.personalQuests ?? [];
    const open = new Set(availableQuests(s, rules).map(q => q.cardId));
    const done = new Set(s.completedQuests ?? []);
    const unavailable = all.filter(q => !open.has(q.cardId) && !done.has(q.cardId) && !s.members.some(x => x.personalQuest === q.cardId));
    extra.replaceChildren(...shuffle(unavailable).slice(0, 2).map(q => h('p', {}, h('strong', {}, questName(rules, q)), ' ',
      h('button', { type: 'button', onclick: () => go(q.cardId) }, 'Retire completing this too'))));
  };
  const abandon = () => {
    if (confirm(`Abandon ${m.name}? Their personal quest returns to the deck, their items to the supply, and their gold is lost.`)) submit({ type: 'retire', member: m.id, abandon: true });
  };
  return h('div', { class: 'row' },
    h('button', { type: 'button', class: 'primary', disabled: !ready, onclick: () => go(), title: ready ? 'The personal quest is fulfilled.' : 'Fulfil the personal quest first.' }, 'Retire'),
    h('button', { type: 'button', class: 'quiet', onclick: abandon }, 'Abandon'),
    cost ? h('button', { type: 'button', class: 'quiet', disabled: !ready || o.inspiration < cost, onclick: offerExtra, title: `Spend ${cost} inspiration for a second personal quest` }, `Second quest (${cost} inspiration)`) : null,
    extra);
}

/** Recruit-form helpers: classes a new character may take, and a starting personal quest. */
export function recruitableClasses(s: CampaignState, rules: CampaignRules) {
  const taken = new Set(s.members.filter(m => !m.retired && m.active).map(m => m.classId));
  return [...rules.classes.values()].filter(cls => classUnlocked(s, rules, cls.id) && !taken.has(cls.id)).sort((a, b) => a.name.localeCompare(b.name));
}
