// Results a finished table hands to the campaign: the host's play page saves them in this browser,
// and the party page prefills its record dialog from them (per edition).
export interface PlayResult {
  edition: string; scenario: string; title: string; success: boolean; level: number; at: string;
  heroes: { campaignId?: string; name: string; classId: string; xp: number; gold: number; resources?: Record<string, number>; treasures: string[] }[];
}

const key = (edition: string) => `libregloom-play-result:${edition}`;

/** Bonus experience for completing a scenario: 4 + 2 × scenario level (rulebook p. 15). */
export const successXp = (level: number) => 4 + 2 * level;

export function savePlayResult(result: PlayResult, storage: Pick<Storage, 'setItem'> = localStorage) {
  storage.setItem(key(result.edition), JSON.stringify(result));
}
export function loadPlayResult(edition: string, storage: Pick<Storage, 'getItem'> = localStorage): PlayResult | null {
  try { const raw = storage.getItem(key(edition)); return raw ? JSON.parse(raw) as PlayResult : null; } catch { return null; }
}
export function clearPlayResult(edition: string, storage: Pick<Storage, 'removeItem'> = localStorage) {
  storage.removeItem(key(edition));
}
