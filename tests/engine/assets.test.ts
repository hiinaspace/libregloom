// Game files in the browser's store, and their transfer from a host to a guest. Synthetic packs only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packHash, sha256, sha256Plain } from '../../src/assets/hash';
import { ART_PACK, classify, importPacks, type Entry } from '../../src/assets/import';
import { MemoryStore } from '../../src/assets/store';
import { transferStatus } from '../../src/assets/status';
import { AssetHost, AssetReceiver, CHUNK, isAssetPacket, type AssetPacket } from '../../src/assets/transfer';
import { LIMITS, looksLikeGlb, looksLikePng, validateFigureBytes, validateManifest, type PackManifest } from '../../src/assets/types';

const text = (s: string) => new TextEncoder().encode(s);
const entry = (path: string, bytes: Uint8Array | string): Entry => {
  const b = typeof bytes === 'string' ? text(bytes) : bytes;
  return { path, size: b.length, read: async () => b };
};
/** Deterministic bytes of a given length. */
const noise = (n: number, seed = 1) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24; } return b; };
const importFolder = (edition: string) => [
  entry(`${edition}/manifest.json`, JSON.stringify({ format: 'libregloom-ghs-import', edition, gameplayFingerprint: 'abc123' })),
  entry(`${edition}/cards.json`, '[]'), entry(`${edition}/scenarios/1.json`, '{}'), entry(`${edition}/CACHEDIR.TAG`, 'x'),
];

test('sha256 in plain code agrees with the platform', async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 65537]) {
    const b = noise(n, n + 1);
    assert.equal(sha256Plain(b), await sha256(b), `length ${n}`);
  }
  assert.equal(sha256Plain(text('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('an import folder and the art files are sorted into packs', async () => {
  const found = await classify([...importFolder('gh2e'), ...importFolder('jotl'), entry('art/camp.json', '{}'), entry('art/standees.zip', 'zip'), entry('art/SHA256SUMS', 'x'), entry('notes.txt', 'x')]);
  assert.deepEqual(found.packs.map(p => p.id).sort(), ['gh2e', ART_PACK, 'jotl']);
  const gh2e = found.packs.find(p => p.id === 'gh2e')!;
  assert.deepEqual(gh2e.files.map(f => f.path).sort(), ['cards.json', 'manifest.json', 'scenarios/1.json']);
  assert.equal(gh2e.kind, 'import');
  assert.equal(found.packs.find(p => p.id === ART_PACK)!.merge, true);
  assert.ok(found.ignored >= 3);
});

test('importing stores files, a manifest with hash, size and version, and replaces a pack on re-import', async () => {
  const store = new MemoryStore();
  const [m] = await importPacks(store, (await classify(importFolder('gh2e'))).packs);
  assert.equal(m.share, 'guests');
  assert.equal(m.size, m.files.reduce((s, f) => s + f.size, 0));
  assert.equal(m.version, 'abc123');
  assert.equal(validateManifest(m), null);
  assert.equal(m.hash, await packHash(m.files));
  assert.equal(new TextDecoder().decode((await store.getFile('gh2e', 'cards.json'))!.bytes), '[]');
  // A newer import without scenarios/1.json drops it.
  const next = importFolder('gh2e').filter(e => !e.path.includes('scenarios'));
  await importPacks(store, (await classify(next)).packs);
  assert.equal(await store.statFile('gh2e', 'scenarios/1.json'), undefined);
  await store.deletePack('gh2e');
  assert.equal(await store.getPack('gh2e'), undefined);
  assert.equal(await store.statFile('gh2e', 'cards.json'), undefined);
});

test('art files merge into the pack already stored', async () => {
  const store = new MemoryStore();
  await importPacks(store, (await classify([entry('camp.json', '{"a":1}')])).packs);
  const [m] = await importPacks(store, (await classify([entry('x/standees.zip', 'zip')])).packs);
  assert.deepEqual(m.files.map(f => f.path), ['camp.json', 'standees.zip']);
  assert.equal(m.share, 'guests');
});

test('manifests are checked: ids, paths, sizes, kinds and the figure rules', async () => {
  const store = new MemoryStore();
  const [good] = await importPacks(store, (await classify([entry('camp.json', '{}')])).packs);
  assert.equal(validateManifest(good), null);
  assert.match(validateManifest({ ...good, files: [{ ...good.files[0], path: '../x.json' }] })!, /bad path/);
  assert.match(validateManifest({ ...good, size: good.size + 1 })!, /size/);
  assert.match(validateManifest({ ...good, share: 'host' })!, /share/);
  assert.match(validateManifest({ ...good, id: 'Bad Id' })!, /id/);
  assert.match(validateManifest({ ...good, files: [{ ...good.files[0], size: LIMITS.file + 1 }], size: LIMITS.file + 1 })!, /large/);
  // A figure pack is one model or one image, with a small cap and the right bytes.
  const fig: PackManifest = { schema: 1, id: 'figure:scoundrel', kind: 'figure', label: 'A figure', version: '1', hash: good.hash, size: 100, share: 'guests', files: [{ path: 'figure.glb', hash: good.files[0].hash, size: 100 }], importedAt: 0, figure: { character: 'scoundrel', format: 'glb' } };
  assert.equal(validateManifest(fig), null);
  assert.match(validateManifest({ ...fig, files: [{ ...fig.files[0], size: LIMITS.figureFile + 1 }], size: LIMITS.figureFile + 1 })!, /large/);
  assert.match(validateManifest({ ...fig, id: 'scoundrel' })!, /figure/);
  assert.match(validateManifest({ ...fig, files: [{ ...fig.files[0], path: 'figure.json' }] })!, /figure file/);
  const glb = new Uint8Array(24); const v = new DataView(glb.buffer); v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, 24, true);
  assert.ok(looksLikeGlb(glb));
  assert.equal(validateFigureBytes('figure.glb', glb), null);
  assert.ok(validateFigureBytes('figure.glb', noise(40)));
  assert.ok(looksLikePng(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(20).fill(0)])));
  assert.ok(validateFigureBytes('figure.png', noise(40)));
});

// ---- a host and a guest on a wire we can cut --------------------------------------------------------------------------

async function hostWith(files: Record<string, Uint8Array>, hostOnly: Record<string, Uint8Array> = {}) {
  const store = new MemoryStore();
  await importPacks(store, (await classify(Object.entries(files).map(([p, b]) => entry(p, b)))).packs);
  await importPacks(store, (await classify(importFolder('gh2e').map(e => ({ ...e })))).packs);
  for (const [p, b] of Object.entries(hostOnly)) await store.putFile('gh2e', p, await sha256(b), b);
  return store;
}
const settle = () => new Promise(r => setTimeout(r, 0));
/** Wires a receiver to a host; `cut` decides whether a packet of that direction is delivered. */
function wire(host: AssetHost, guest: { store: MemoryStore; opts?: ConstructorParameters<typeof AssetReceiver>[2] }, cut: { open: boolean; toGuest?: (p: AssetPacket) => AssetPacket | null } = { open: true }) {
  const sent: AssetPacket[] = [];
  const receiver: AssetReceiver = new AssetReceiver(guest.store, p => {
    if (!cut.open) return false;
    sent.push(p);
    queueMicrotask(() => void host.handle(p as AssetPacket, reply));
    return true;
  }, guest.opts);
  const reply = (p: AssetPacket) => {
    if (!cut.open) return;
    const out = cut.toGuest ? cut.toGuest(p) : p;
    if (out) queueMicrotask(() => void receiver.handle(out));
  };
  return { receiver, sent };
}
const until = async (test: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw Error('timed out'); await new Promise(r => setTimeout(r, 5)); } };

test('a guest receives every shared pack by hash, verified', async () => {
  const art = noise(CHUNK * 5 + 123, 7), small = text('{"room":1}');
  const hostStore = await hostWith({ 'camp.json': small, 'standees.zip': art });
  const host = new AssetHost(hostStore);
  const guestStore = new MemoryStore();
  transferStatus.set({ state: 'none' });
  const { receiver, sent } = wire(host, { store: guestStore });
  receiver.start();
  await until(() => transferStatus.get().state === 'done');
  assert.deepEqual((await guestStore.getFile(ART_PACK, 'standees.zip'))!.bytes, art);
  assert.equal(await sha256((await guestStore.getFile(ART_PACK, 'camp.json'))!.bytes), await sha256(small));
  const pack = await guestStore.getPack(ART_PACK);
  assert.equal(pack!.hash, (await hostStore.getPack(ART_PACK))!.hash);
  assert.equal((await guestStore.getPack('gh2e'))?.hash, (await hostStore.getPack('gh2e'))!.hash, 'the import travels too');
  assert.equal((await guestStore.getFile('gh2e', 'cards.json'))!.size, 2);
  assert.equal(transferStatus.get().bytesDone, transferStatus.get().bytesTotal);
  const gets = sent.filter(p => p.op === 'get') as Extract<AssetPacket, { op: 'get' }>[];
  assert.ok(gets.every(g => g.len <= CHUNK), 'chunks are bounded');
  receiver.stop(); host.close();
});

test('a guest asks for a file the host does not share and is told it is gone', async () => {
  const hostStore = await hostWith({ 'camp.json': text('{}') });
  const host = new AssetHost(hostStore);
  const secret = { hash: await sha256(text('private to the host')) };
  await hostStore.putFile('zz', 'x.json', secret.hash, text('private to the host'));
  const replies: AssetPacket[] = [];
  await host.handle({ type: 'asset', op: 'get', id: 1, hash: secret.hash, off: 0, len: 10 }, p => replies.push(p));
  assert.equal(replies[0].op, 'gone');
  host.close();
});

test('the second session transfers nothing, and a changed file transfers alone', async () => {
  const a = noise(CHUNK * 2 + 5, 3), b = noise(CHUNK + 9, 4);
  const hostStore = await hostWith({ 'camp.json': text('{"v":1}'), 'standees.zip': a });
  const host = new AssetHost(hostStore);
  const guestStore = new MemoryStore();
  let w = wire(host, { store: guestStore });
  transferStatus.set({ state: 'none' }); w.receiver.start();
  await until(() => transferStatus.get().state === 'done'); w.receiver.stop();
  w = wire(host, { store: guestStore });
  transferStatus.set({ state: 'none' }); w.receiver.start();
  await until(() => transferStatus.get().state === 'done');
  assert.equal(w.sent.filter(p => p.op === 'get').length, 0, 'everything was cached');
  w.receiver.stop();
  // The host re-imports the model pack.
  await importPacks(hostStore, (await classify([entry('standees.zip', b)])).packs);
  w = wire(host, { store: guestStore });
  transferStatus.set({ state: 'none' }); w.receiver.start();
  await until(() => transferStatus.get().state === 'done');
  const gets = w.sent.filter(p => p.op === 'get') as Extract<AssetPacket, { op: 'get' }>[];
  assert.ok(gets.length > 0 && gets.length <= Math.ceil(b.length / CHUNK));
  assert.deepEqual((await guestStore.getFile(ART_PACK, 'standees.zip'))!.bytes, b);
  w.receiver.stop(); host.close();
});

test('a transfer cut midway resumes from what the guest kept', async () => {
  const big = noise(CHUNK * 40, 11);
  const hostStore = await hostWith({ 'standees.zip': big });
  const host = new AssetHost(hostStore);
  const guestStore = new MemoryStore();
  const cut = { open: true, toGuest: undefined as undefined | ((p: AssetPacket) => AssetPacket | null) };
  let delivered = 0;
  cut.toGuest = p => { if (p.op === 'chunk' && ++delivered > 20) { cut.open = false; return null; } return p; };
  const opts = { saveEvery: CHUNK * 4, stallMs: 10_000 };
  let w = wire(host, { store: guestStore, opts }, cut);
  transferStatus.set({ state: 'none' }); w.receiver.start();
  await until(() => !cut.open);
  await settle();
  await w.receiver.pause();
  w.receiver.stop();
  assert.equal(await guestStore.statFile(ART_PACK, 'standees.zip'), undefined);
  const partial = await guestStore.getPartial(await sha256(big));
  assert.ok(partial && partial.length >= CHUNK * 16 && partial.length < big.length, 'a partial copy was kept');
  // Another session: the link is back.
  const open = { open: true };
  w = wire(host, { store: guestStore, opts }, open);
  transferStatus.set({ state: 'none' }); w.receiver.start();
  await until(() => transferStatus.get().state === 'done');
  const bigHash = await sha256(big);
  const gets = (w.sent.filter(p => p.op === 'get') as Extract<AssetPacket, { op: 'get' }>[]).filter(g => g.hash === bigHash);
  assert.equal(gets[0].off, partial!.length, 'asked from where it had got to');
  assert.ok(gets.length <= Math.ceil((big.length - partial!.length) / CHUNK) + 1);
  assert.deepEqual((await guestStore.getFile(ART_PACK, 'standees.zip'))!.bytes, big);
  w.receiver.stop(); host.close();
});

test('lost chunks are asked for again; requests never run past the window', async () => {
  const big = noise(CHUNK * 12, 5);
  const hostStore = await hostWith({ 'standees.zip': big });
  const host = new AssetHost(hostStore);
  const guestStore = new MemoryStore();
  let dropped = false;
  const cut = { open: true, toGuest: (p: AssetPacket) => { if (p.op === 'chunk' && p.off === CHUNK * 3 && !dropped) { dropped = true; return null; } return p; } };
  const { receiver, sent } = wire(host, { store: guestStore, opts: { stallMs: 100, window: 4 } }, cut);
  transferStatus.set({ state: 'none' }); receiver.start();
  // Before any chunk is delivered at most `window` requests are out.
  assert.ok(sent.filter(p => p.op === 'get').length <= 4);
  await until(() => transferStatus.get().state === 'done');
  assert.ok(dropped);
  assert.deepEqual((await guestStore.getFile(ART_PACK, 'standees.zip'))!.bytes, big);
  receiver.stop(); host.close();
});

test('a corrupt file is refused: retried, then reported', async () => {
  const data = noise(CHUNK + 100, 9);
  const hostStore = await hostWith({ 'standees.zip': data });
  const host = new AssetHost(hostStore);
  const guestStore = new MemoryStore();
  const cut = { open: true, toGuest: (p: AssetPacket) => (p.op === 'chunk' ? { ...p, data: p.data.replace(/^./, c => (c === 'A' ? 'B' : 'A')) } : p) };
  const { receiver } = wire(host, { store: guestStore }, cut);
  transferStatus.set({ state: 'none' }); receiver.start();
  await until(() => transferStatus.get().state === 'failed');
  assert.equal(await guestStore.statFile(ART_PACK, 'standees.zip'), undefined, 'nothing unverified is stored');
  receiver.stop(); host.close();
});

test('a host with nothing to share says so', async () => {
  const host = new AssetHost(new MemoryStore());
  const guestStore = new MemoryStore();
  const { receiver } = wire(host, { store: guestStore });
  transferStatus.set({ state: 'none' }); receiver.start();
  await until(() => transferStatus.get().state === 'nothing');
  receiver.stop(); host.close();
  assert.ok(isAssetPacket({ type: 'asset', op: 'hello' }) && !isAssetPacket({ type: 'chat' }));
});

/** A store as a browser's: reading a file's bytes takes a while, and longer for a big one. Counts the reads. */
class SlowStore extends MemoryStore {
  reads = 0;
  override async getByHash(hash: string) { this.reads++; const f = await super.getByHash(hash); await new Promise(r => setTimeout(r, f && f.size > 200_000 ? 12 : 3)); return f; }
}

test('two guests on different files: the host answers each in the order it asked, and reads a file once', async () => {
  const store = new SlowStore();
  const files = [entry('camp.json', noise(10 * CHUNK, 3)), entry('crypt.json', noise(8 * CHUNK, 4)), entry('standees.zip', noise(20 * CHUNK, 5))];
  await importPacks(store, (await classify(files)).packs);
  const pack = (await store.getPack(ART_PACK))!; store.reads = 0;
  const host = new AssetHost(store); const heard: Record<string, number[]> = { a: [], b: [], c: [] }; let id = 0;
  const jobs: Promise<void>[] = [];
  // Every guest is on its own file, six requests ahead, and they take turns.
  for (let k = 0; k < 8; k++) for (const [n, who] of ['a', 'b', 'c'].entries()) {
    const f = pack.files[n];
    jobs.push(host.handle({ type: 'asset', op: 'get', id: ++id, hash: f.hash, off: (k % 5) * CHUNK, len: CHUNK }, p => { if (p.op === 'chunk') heard[who].push(p.id); }));
    if (k % 3 === 2) await new Promise(r => setTimeout(r, 2));
  }
  await Promise.all(jobs); host.close();
  for (const [who, ids] of Object.entries(heard)) { assert.equal(ids.length, 8, who); assert.deepEqual(ids, [...ids].sort((x, y) => x - y), `guest ${who} was answered out of order`); }
  assert.equal(store.reads, 3);
});

test('pieces that arrive in another order are kept: the file completes without being asked for twice', async () => {
  const big = noise(12 * CHUNK + 5, 9); const host = new AssetHost(await hostWith({ 'camp.json': big }));
  const hash = await sha256(big);
  const store = new MemoryStore(); const asked: number[] = []; let held: AssetPacket[] = [];
  const guest: AssetReceiver = new AssetReceiver(store, p => { if (p.op === 'get' && p.hash === hash) asked.push(p.off); void host.handle(p, r => { if (r.op !== 'chunk') { void guest.handle(r); return; } held.push(r); }); return true; }, { stallMs: 60_000 });
  transferStatus.set({ state: 'none' }); guest.start();
  const pump = setInterval(() => { const all = held; held = []; for (const p of all.reverse()) void guest.handle(p); }, 5);
  try { await until(() => transferStatus.get().state === 'done'); } finally { clearInterval(pump); guest.stop(); host.close(); }
  assert.deepEqual((await store.getFile(ART_PACK, 'camp.json'))!.bytes, big);
  assert.equal(asked.length, 13); assert.equal(new Set(asked).size, 13);
});
