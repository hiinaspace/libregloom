// Holds the campaign journal in this browser and shares it with seats.
// The host validates every command, as the table session does
// (multiplayer.ts): guests send actions with the revision they saw and get
// the whole journal back, which they replay with the same rules.
import { invitation } from '../multiplayer';
import { editionKey } from '../edition';
import { localLinks, type Connect, type Link } from '../link';
import { remoteLinks } from '../remote-link';
import type { CampaignRules } from './data';
import {
  STATE_FORMAT, replayCampaign, step, validateState,
  type CampaignAction, type CampaignJournal, type CampaignState, type Revision,
} from './state';

export const STORAGE_KEY = 'libregloom-campaign';
export const FILE_FORMAT = 'libregloom-campaign-journal';

export interface CampaignView { journal: CampaignJournal; history: Revision[]; seat: number; error?: string; status?: string }
type Render = (view: CampaignView | null, message?: string) => void;

export function loadJournal(storage: Pick<Storage, 'getItem'> = localStorage): CampaignJournal | null {
  const raw = storage.getItem(editionKey(STORAGE_KEY));
  if (!raw) return null;
  try {
    const journal = JSON.parse(raw) as CampaignJournal;
    return validateState(journal.base) ? null : journal;
  } catch { return null; }
}
export const saveJournal = (journal: CampaignJournal, storage: Pick<Storage, 'setItem'> = localStorage) =>
  storage.setItem(editionKey(STORAGE_KEY), JSON.stringify(journal));

/** File for backup: the journal, so the log survives. */
export function exportFile(journal: CampaignJournal) {
  return JSON.stringify({ format: FILE_FORMAT, version: 1, exportedAt: new Date().toISOString(), ...journal }, null, 1);
}
/** Reads a backup: a journal export, or a bare campaign state (starts a fresh log). */
export function importFile(text: string, rules: CampaignRules): CampaignJournal {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw Error('That file is not JSON.'); }
  const record = data as { format?: string; base?: CampaignState; commands?: unknown };
  const journal: CampaignJournal = record?.format === FILE_FORMAT
    ? { base: record.base as CampaignState, commands: Array.isArray(record.commands) ? record.commands as CampaignJournal['commands'] : [] }
    : record?.format === STATE_FORMAT ? { base: { ...(data as CampaignState), source: { ...(data as CampaignState).source, kind: 'file' } }, commands: [] }
      : (() => { throw Error('Not a Libregloom campaign file.'); })();
  const problem = validateState(journal.base);
  if (problem) throw Error(`Campaign file rejected: ${problem}.`);
  replayCampaign(journal, rules); // throws if any logged command no longer applies
  return journal;
}

type GuestPacket = { type: 'join'; token: string } | { type: 'command'; id: string; revision: number; action: CampaignAction };
type HostPacket = { type: 'journal'; journal: CampaignJournal; seat: number; ack?: string; error?: string };

/**
 * Owns the journal on this browser. `share` opens host links for seats 1-2;
 * without it the store is a single local seat.
 */
export function hostCampaign(initial: CampaignJournal, rules: CampaignRules, render: Render) {
  let journal = initial;
  let history = replayCampaign(journal, rules);
  const guests = new Map<number, Link>();
  let stop = () => {};
  const publish = (seat: number, ack?: string, error?: string) => {
    if (seat === 0) render({ journal, history, seat: 0, error });
    else guests.get(seat)?.send({ type: 'journal', journal, seat, ack, error } satisfies HostPacket);
  };
  function accept(seat: number, id: string, revision: number, action: CampaignAction) {
    if (journal.commands.some(c => c.seat === seat && c.id === id)) { publish(seat, id); return; }
    try {
      const command = { id, seat, revision, action };
      const next = step(history, command, rules);
      journal = { ...journal, commands: [...journal.commands, command] };
      history = [...history, next];
      saveJournal(journal);
    } catch (error) {
      publish(seat, id, error instanceof Error ? error.message : 'Command failed.');
      return;
    }
    publish(0, undefined);
    for (const s of guests.keys()) publish(s, s === seat ? id : undefined);
  }
  saveJournal(journal);
  publish(0);
  return {
    get journal() { return journal; },
    get history() { return history; },
    submit(action: CampaignAction) { accept(0, crypto.randomUUID(), history.length - 1, action); },
    /** Replaces the whole journal (file import or reseed); logged as a fresh start. */
    replace(next: CampaignJournal) {
      journal = next; history = replayCampaign(journal, rules); saveJournal(journal);
      publish(0); for (const s of guests.keys()) publish(s);
    },
    share(code: string, onHostIdentity?: (identity: string) => void) {
      stop();
      const [room, , , password] = code.split('.');
      const connect: Connect = link => {
        let seat: number | undefined;
        return {
          receive(packet) {
            const input = packet as GuestPacket;
            if (input?.type === 'join' && seat === undefined) {
              seat = ([1, 2] as const).find(s => input.token === invitation(code, s));
              if (seat === undefined) { link.close(); return; }
              guests.get(seat)?.close();
              guests.set(seat, link);
              publish(seat);
            } else if (seat !== undefined && guests.get(seat) === link && input?.type === 'command'
              && typeof input.id === 'string' && Number.isSafeInteger(input.revision)) {
              accept(seat, input.id, input.revision, input.action);
            }
          },
          closed() { if (seat !== undefined && guests.get(seat) === link) guests.delete(seat); },
        };
      };
      // A separate room name keeps campaign packets apart from a table hosted with the same code.
      stop = password
        ? remoteLinks({ room: `campaign-${room}`, password, onHostIdentity, onError: message => render({ journal, history, seat: 0, error: message }) }, connect)
        : localLinks(`campaign-${room}`, true, connect);
    },
    close() { stop(); },
  };
}

/** A seat that edits a campaign hosted elsewhere. */
export function joinCampaign(invite: string, rules: CampaignRules, render: Render) {
  const [room, seatText, secret, password, hostId] = invite.split('.');
  const seat = Number(seatText);
  if (!room || !secret || (seat !== 1 && seat !== 2)) throw Error('Invalid seat invitation.');
  const token = [room, seatText, secret].join('.');
  let active: Link | undefined;
  let pending: GuestPacket | undefined;
  let journal: CampaignJournal | null = null;
  let retry: ReturnType<typeof setInterval> | undefined;
  const connect: Connect = link => {
    active = link;
    const join = () => link.send({ type: 'join', token } satisfies GuestPacket);
    join(); clearInterval(retry); retry = setInterval(join, 900);
    return {
      receive(packet) {
        const next = packet as HostPacket;
        if (next?.type !== 'journal' || next.seat !== seat) return;
        clearInterval(retry);
        if (pending?.type === 'command' && next.ack === pending.id) pending = undefined;
        try {
          journal = next.journal;
          render({ journal, history: replayCampaign(journal, rules), seat, error: next.error });
        } catch (error) { render(null, `Could not replay the host's campaign: ${(error as Error).message}`); }
      },
      closed() { if (active === link) { active = undefined; clearInterval(retry); render(null, 'Reconnecting…'); } },
    };
  };
  const stop = password && hostId
    ? remoteLinks({ room: `campaign-${room}`, password, hostId, onError: message => render(null, message) }, connect)
    : localLinks(`campaign-${room}`, false, connect);
  return {
    submit(action: CampaignAction) {
      if (!journal || pending) return;
      pending = { type: 'command', id: crypto.randomUUID(), revision: journal.commands.length, action };
      active?.send(pending);
    },
    close() { clearInterval(retry); stop(); },
  };
}
