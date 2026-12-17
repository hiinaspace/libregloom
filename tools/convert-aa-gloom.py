#!/usr/bin/env python3
"""Converts the Monster Mover scenarios (AluminumAngel/gloom, MIT, (c) 2022 Daniel Nelson)
into Libregloom fixtures with expected monster plans. Run once; the output is committed
under tests/engine/monster-ai/ (see NOTICE.md there).

    uv run --no-project python tools/convert-aa-gloom.py <aa-gloom checkout> tests/engine/monster-ai

The scenarios file is plain Python that fills in a scenario object; this script runs it
against a recording stub, once per rule set, and writes what it recorded: the board, the
figures, the action and the answers the original author hand-checked. Nothing of the
original solver is used.
"""
import importlib.util, json, sys
from pathlib import Path

SRC = Path(sys.argv[1]); OUT = Path(sys.argv[2])
W, H = 16, 7  # the original grid: columns of 7 hexes, odd columns raised half a hex
RULESETS = {0: 'fh', 1: 'gh', 2: 'jotl'}  # the author's numbering: Frosthaven, Gloomhaven, Jaws of the Lion
DIRS = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]  # same order as src/engine/geometry.ts neighbors

class Stub:
    def __init__(self, rules):
        self.valid = True; self.correct_answer = None
    def prepare_map(self): pass
    def set_rules(self, rules):
        self.FROST_RULES = rules == 0; self.GLOOM_RULES = rules == 1; self.JOTL_RULES = rules == 2

def load_scenarios():
    spec = importlib.util.spec_from_file_location('aa_scenarios', SRC / 'server' / 'scenarios.py')
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod

def neighbors(loc):
    row, col = loc % H, loc // H
    bottom, top, left, right = row == 0, row == H - 1, col == 0, col == W - 1
    bcv = (col + 1) % 2; base = bcv == 1
    n = [-1] * 6
    if not left:
        if not bottom or not base: n[3] = loc - H - bcv
        if not top or base: n[2] = loc - H + 1 - bcv
    if not top: n[1] = loc + 1
    if not right:
        if not top or base: n[0] = loc + H + 1 - bcv
        if not bottom or not base: n[5] = loc + H - bcv
    if not bottom: n[4] = loc - 1
    return n

def virtual_neighbor(loc, edge):
    """The (column, row) beside `loc` across `edge`, even when it lies off the original grid."""
    col, row = loc // H, loc % H
    bcv = (col + 1) % 2
    return [(col + 1, row + 1 - bcv), (col, row + 1), (col - 1, row + 1 - bcv), (col - 1, row - bcv), (col, row - 1), (col + 1, row - bcv)][edge]

def axial_cr(col, row):
    return col, row - col // 2

def axial(loc):
    col, row = loc // H, loc % H
    return col, row - col // 2          # adjacency-preserving map onto axial (q, r)

SHIFT_R = 7
def to_offset(loc):
    q, r = axial(loc); r += SHIFT_R
    return q + (r - (r & 1)) // 2, r    # odd-r offset, like the fixtures

COL0 = min(to_offset(l)[0] for l in range(W * H))
def cell(loc):
    c, r = to_offset(loc); return [c - COL0, r]

def snapshot(index, rules):
    s = Stub(rules)
    mod = load_scenarios()
    mod.init_from_test_scenario(s, index, rules)
    return s

def dump(obj, depth=0):
    """JSON with the top levels spread over lines and the leaves compact."""
    pad = ' ' * (depth + 1)
    if depth < 3 and isinstance(obj, dict):
        return '{\n' + ',\n'.join(f'{pad}{json.dumps(k)}: {dump(v, depth + 1)}' for k, v in obj.items()) + '\n' + ' ' * depth + '}'
    if depth < 3 and isinstance(obj, list) and obj and isinstance(obj[0], (dict, str)) and len(obj) > 1:
        return '[\n' + ',\n'.join(pad + json.dumps(v) for v in obj) + '\n' + ' ' * depth + ']'
    return json.dumps(obj)

def convert():
    OUT.mkdir(parents=True, exist_ok=True)
    mod = load_scenarios()
    summary = []
    index = 0
    while True:
        index += 1
        probe = snapshot(index, 0)
        if not probe.valid: break
        scenes = {}
        for rules, name in RULESETS.items():
            s = snapshot(index, rules)
            scenes.setdefault(scene_key(s), []).append((name, s))
        for n, (key, group) in enumerate(scenes.items()):
            write_fixture(index, n, group, summary)
    (OUT / 'index.json').write_text(json.dumps(summary, indent=1) + '\n')
    print(f'{len(summary)} fixtures from {index - 1} scenarios')

def scene_key(s):
    return json.dumps([s.figures, s.contents, s.initiatives, [[bool(x) for x in w] for w in s.walls], s.aoe,
                       s.ACTION_MOVE, s.ACTION_RANGE, s.ACTION_TARGET, s.FLYING, s.JUMPING, s.TELEPORT, s.MUDDLED])

def write_fixture(index, variant, group, summary):
    s = group[0][1]
    skipped = []
    tokens = {' ': '.', 'O': '#', 'X': '=', 'T': '^', 'H': '~', 'D': ':', 'I': '*'}
    grid = {}
    for loc in range(W * H):
        c, r = cell(loc); grid[(c, r)] = tokens[s.contents[loc]]
    width = max(c for c, _ in grid) + 1; height = max(r for _, r in grid) + 1
    rows = [' '.join(grid.get((c, r), '-') for c in range(width)) for r in range(height)]
    nb = [neighbors(l) for l in range(W * H)]
    walls = []
    for loc in range(W * H):
        for edge in range(6):
            if s.walls[loc][edge]:
                other = nb[loc][edge]
                (q, r), (q2, r2) = axial(loc), axial_cr(*virtual_neighbor(loc, edge))
                d = DIRS.index((q2 - q, r2 - r))
                a = cell(loc)
                b = cell(other) if other != -1 else None
                if [a, d] not in walls and (b is None or [b, (d + 3) % 6] not in walls):
                    walls.append([a, d])
    ident = f'aa-{index:03d}' + ('' if variant == 0 else 'abcdef'[variant])
    ids = {}; figures = []
    for loc in range(W * H):
        f = s.figures[loc]
        if f == ' ': continue
        c, r = cell(loc)
        fid = {'C': 'c', 'M': 'm', 'A': 'a'}[f] + f'{c}-{r}' if f != 'A' else 'active'
        ids[loc] = fid
        fig = {'id': fid, 'name': {'C': 'Character', 'M': 'Monster', 'A': 'Active monster'}[f] + ('' if f == 'A' else f' {c},{r}'),
               'kind': 'hero' if f == 'C' else 'monster', 'at': [c, r], 'hp': 10}
        if f == 'C' and s.initiatives[loc]: fig['initiative'] = s.initiatives[loc]
        if f == 'A' and s.MUDDLED: fig['conditions'] = ['muddle']
        figures.append(fig)
    action = {}
    if s.ACTION_MOVE: action['move'] = s.ACTION_MOVE
    if s.TELEPORT: action['mode'] = 'teleport'
    elif s.FLYING: action['mode'] = 'fly'
    elif s.JUMPING: action['mode'] = 'jump'
    if s.FLYING and s.TELEPORT: action['flying'] = True  # a flying monster teleporting lands on obstacles and traps
    if s.ACTION_TARGET > 0:
        action['attack'] = 1
        if s.ACTION_RANGE: action['range'] = s.ACTION_RANGE
        if s.ACTION_TARGET != 1: action['targets'] = 'all' if s.ACTION_TARGET == 6 else s.ACTION_TARGET
        hexes = [i for i in range(49) if s.aoe[i]]
        if hexes:
            pat = []
            for i in hexes:  # the 7x7 aoe grid uses the same layout; its centre is cell 24 (column 3, row 3)
                q, r = i // 7, i % 7 - (i // 7) // 2
                pat.append({'q': q - 3, 'r': r - 2})
            action['aoe'] = {'hexes': pat, **({'melee': True} if not s.ACTION_RANGE else {})}
    expect = {}
    for name, sc in group:
        if not sc.correct_answer:
            skipped.append(f'no answer listed for {name}'); continue
        ans = []
        for tup in sorted(sc.correct_answer):
            ans.append({'move': cell(tup[0]), 'attacks': sorted(ids[t] for t in tup[1:])})
        expect[name] = ans
    fixture = {
        'schema': 1, 'id': f'monster-ai/{ident}', 'title': f'Monster Mover scenario {index}', 'category': 'Monster AI',
        'look': (group[0][1].message or f'Scenario {index}').strip() or f'Scenario {index}',
        'map': rows, 'figures': figures,
        **({'walls': [{'at': a, 'edge': d} for a, d in walls]} if walls else {}),
        'ai': {'figure': 'active', 'action': action, 'outside': 'open', 'expect': expect,
               'source': f'AluminumAngel/gloom server/scenarios.py scenario {index} (MIT, (c) 2022 Daniel Nelson)',
               **({'skipped': skipped} if skipped else {})},
    }
    (OUT / f'{ident}.json').write_text(dump(fixture) + '\n')
    summary.append({'id': ident, 'scenario': index, 'rules': sorted(expect), 'skipped': skipped})

convert()
