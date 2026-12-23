// Marks (production annotate mode): the trail ring, the bounded store, what a host accepts from a guest, the export zip,
// and a mark crossing the session link with its acknowledgement.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { fakeNet } from '../../src/bench/fake-net';
import { bundleMarks, bundleName } from '../../src/feedback/bundle';
import { LIMITS, MARK_SCHEMA, MarkStore, validateMark, type Mark } from '../../src/feedback/store';
import { Trail, TRAIL_MAX, actionSummary } from '../../src/feedback/trail';
import { hostTable, joinTable, seatInvite, tableCode, useTransport, transport } from '../../src/play/net';

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const globalStore = mem();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: globalStore });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_k: string, _o: unknown, fn: (l: unknown) => Promise<void>) => fn({}) } } });

const PNG = Buffer.from('iVBORw0KGgo=', 'base64').toString('base64');
const mark = (n: number, extra: Partial<Mark> = {}): Mark => ({
  schema: MARK_SCHEMA, id: `mark-${String(n).padStart(4, '0')}`, at: '2026-12-01T10:00:00Z', ms: n, role: 'guest', seat: 1, note: `note ${n}`,
  page: 'play.html', build: 't', engine: 't', viewport: { w: 1440, h: 900, dpr: 1 }, ua: 'node', revision: n, state: {}, screen: {}, trail: [], ...extra });

test('the trail is a ring: old events leave, order and revision stay', () => {
  let t = 0;
  const trail = new Trail({ ms: () => t, at: () => 1000 + t });
  trail.revision = 3;
  for (let i = 0; i < TRAIL_MAX + 50; i++) { t = i; trail.push('click', { i }); }
  assert.equal(trail.length, TRAIL_MAX);
  const last = trail.recent(2);
  assert.deepEqual(last.map(e => e.detail.i), [TRAIL_MAX + 48, TRAIL_MAX + 49]);
  assert.equal(last[0].rev, 3);
  last[0].detail.i = -1;
  assert.notEqual(trail.recent(2)[0].detail.i, -1, 'recent hands out copies');
});

test('an action reaches the trail as its type and ids, never a whole payload', () => {
  const s = actionSummary({ type: 'move', hero: 'h1', path: [{ q: 1, r: 2 }], text: 'x'.repeat(500) });
  assert.equal(s.type, 'move');
  assert.ok(JSON.stringify(s).length < 300);
});

test('validateMark clamps what a guest sends and rejects what is not a mark', () => {
  assert.throws(() => validateMark({ schema: 2 }), /Not a mark/);
  assert.throws(() => validateMark({ schema: MARK_SCHEMA, id: '../x' }), /id/);
  const m = validateMark({ ...mark(1), note: 'n'.repeat(5000), tag: 'broken', pin: { x: 9, y: -2, el: 'e' }, image: { type: 'image/png', w: 1, h: 1, data: 'A'.repeat(LIMITS.wireImage + 10) } }, true);
  assert.equal(m.note.length, LIMITS.note);
  assert.equal(m.tag, 'broken');
  assert.deepEqual([m.pin!.x, m.pin!.y], [1, 0]);
  assert.equal(m.image, undefined, 'an oversize picture is dropped, not the mark');
  assert.ok(validateMark({ ...mark(2), image: { type: 'image/png', w: 1, h: 1, data: PNG } }, true).image);
  assert.equal(validateMark({ ...mark(3), image: { type: 'text/html', w: 1, h: 1, data: PNG } }).image, undefined);
});

test('the store keeps marks, ignores a repeat, survives a reload and stays under its byte budget', () => {
  const st = mem();
  const store = new MarkStore(st, 's1');
  assert.equal(store.add(mark(1)), true);
  assert.equal(store.add(mark(1)), false);
  assert.equal(new MarkStore(st, 's2').list().length, 1, 'a reload sees it');
  for (let i = 2; i <= 120; i++) store.add(mark(i, { image: { type: 'image/png', w: 1, h: 1, data: 'A'.repeat(LIMITS.image - 10) } }));
  const size = (st.getItem('libregloom-feedback:v1') ?? '').length;
  assert.ok(size <= LIMITS.bytes, `stored ${size}`);
  assert.ok(store.list().length <= LIMITS.marks);
  assert.equal(store.list().at(-1)!.id, 'mark-0120', 'the newest mark always stays');
  assert.ok(store.list().at(-1)!.image, 'and keeps its picture');
  assert.ok(store.list().slice(0, 5).every(m => !m.image), 'older marks lose pictures first');
});

test('a storage that refuses writes never breaks the page', () => {
  const store = new MarkStore({ getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} }, 's');
  assert.doesNotThrow(() => store.add(mark(1)));
  assert.equal(store.list().length, 1);
});

test('the export is a zip of JSON with the pictures beside it', () => {
  const store = new MarkStore(null, 'sess');
  store.add(mark(1, { image: { type: 'image/png', w: 1, h: 1, data: PNG } }));
  store.add(mark(2));
  store.addError({ at: 'now', ms: 1, message: 'boom' });
  const zip = unzipSync(bundleMarks(store.snapshot(), { build: 'b', engine: 'e', journal: { name: 'room', value: { setup: 1 } }, trail: [], now: new Date('2026-12-01T10:00:00Z') }));
  const names = Object.keys(zip).sort();
  assert.ok(names.includes('README.txt') && names.includes('manifest.json') && names.includes('errors.json') && names.includes('journal-room.json'));
  assert.equal(names.filter(n => /^marks\/.*\.json$/.test(n)).length, 2);
  const png = names.find(n => n.endsWith('.png'))!;
  assert.deepEqual([...zip[png]].slice(0, 4), [0x89, 0x50, 0x4e, 0x47]);
  const manifest = JSON.parse(strFromU8(zip['manifest.json']));
  assert.equal(manifest.marks.length, 2);
  assert.equal(manifest.errors, 1);
  const first = JSON.parse(strFromU8(zip[names.find(n => /marks\/001-.*\.json$/.test(n))!]));
  assert.equal(first.image.file.endsWith('.png'), true);
  assert.match(bundleName(new Date(2026, 11, 1, 9, 5), 'ab/cd'), /^libregloom-marks-20261201-0905-abcd\.zip$/);
});

test('a guest mark reaches the host once and is acknowledged; a bad or oversize one is not', async () => {
  const wire = { ...transport };
  const net = fakeNet('normal', { random: () => 0.5 });
  useTransport({ local: net.local, remote: net.remote });
  const code = tableCode();
  const got: { seat: number; id: string }[] = [];
  const acks: string[] = [];
  const game = { seats: 2, apply: (h: readonly number[]) => h.length, view: (h: readonly number[]) => ({ revision: h.length - 1 }) };
  const host = hostTable(code, game, [0], { seed: 1, commands: [] }, () => {}, undefined, undefined, { onMark: (seat, m) => got.push({ seat, id: (m as Mark).id }) });
  const guest = joinTable(seatInvite(code, 1), () => {}, { onMarkAck: id => acks.push(id) });
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  try {
    for (let i = 0; i < 100 && !guest.linked(); i++) await sleep(50);
    assert.equal(guest.mark(mark(1)), true);
    guest.mark({ ...mark(2), note: 'x'.repeat(200_000) } as Mark);
    for (let i = 0; i < 100 && !acks.length; i++) await sleep(50);
    await sleep(100);
    assert.deepEqual(got, [{ seat: 1, id: 'mark-0001' }]);
    assert.deepEqual(acks, ['mark-0001']);
  } finally { guest.close(); host.close(); net.close(); useTransport(wire); }
});

test('two tabs of one browser keep the marks the other wrote', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
  const a = new MarkStore(storage, 'a'), b = new MarkStore(storage, 'b');
  a.add(mark(1));
  b.add(mark(2));
  a.add(mark(3));
  assert.deepEqual(new MarkStore(storage, 'c').list().map(m => m.id).sort(), [mark(1).id, mark(2).id, mark(3).id].sort());
});

test('two tabs that write from a stale read do not lose who sent a mark, or that it was acknowledged', () => {
  // Each tab sees the other's write late, as real tabs in separate processes do.
  let shared: string | null = null; const views: Record<string, string | null> = { host: null, guest: null };
  const tab = (name: string) => ({ getItem: () => views[name], setItem: (_: string, v: string) => { views[name] = shared = v; }, removeItem: () => { views[name] = shared = null; } });
  const host = new MarkStore(tab('host'), 's'), guest = new MarkStore(tab('guest'), 's');
  const deliver = (name: string, store: MarkStore) => { views[name] = shared; store.reconcile(); };
  guest.add(mark(1)); views.host = shared;
  host.add(mark(1, { from: { seat: 1, receivedAt: '2026-12-23T00:00:00.000Z' } }));
  guest.update(mark(1).id, { sent: true }); // written before the host's copy arrived here: `from` is gone from storage
  assert.equal(new MarkStore({ ...tab('host'), getItem: () => shared }, 's').list()[0].from, undefined);
  let writes = 0;
  for (let before = ''; before !== shared && writes < 5; writes++) { before = shared!; deliver('host', host); deliver('guest', guest); }
  const [kept] = new MarkStore({ ...tab('host'), getItem: () => shared }, 's').list();
  assert.equal(kept.from?.seat, 1);
  assert.equal(kept.sent, true);
  assert.ok(writes < 5, 'the tabs settle');
});
