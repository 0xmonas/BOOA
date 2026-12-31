// Rewind: every picture a BOOA has had, from the original to now. Pure: the chain and the cache are the caller's.

import { BOOA_PALETTES, LEVELS } from './booa-palettes';
import { LIMITS } from './contracts/booa-config';
import { SIZES, sheetLayout, type SizeId, type Slot } from './banner';

export const SIDE = 64;
const PIXELS = SIDE * SIDE;
/** The most changes shown for one BOOA; older ones are left out and the answer says so. */
export const MAX_STEPS = 60;

export type Picture = { palette: string[]; px: Uint8Array };
export type PictureJson = { palette: string[]; px: string };

/** Everything a holder can save. Empty words and picks mean the ones from the mint; picks are numbers in the contract's lists. */
export type Saved = {
  palette: number; levels: number; bg: string; paint: string;
  keep: number; vibe: string; personality: number[]; boundaries: number[]; skills: number[]; domains: number[];
};
export const ORIGINAL: Saved = { palette: 0, levels: 16, bg: '', paint: '0x', keep: 0, vibe: '', personality: [], boundaries: [], skills: [], domains: [] };

// The renderer writes one shape and nothing else: a ground (none when it is transparent), then runs of one colour along a row.
// Anything that is not exactly that is refused, so no drawing program ever sees an SVG from the chain.
const DOC = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 -0\.5 64 64" shape-rendering="crispEdges">(?:<rect fill="(#[0-9A-Fa-f]{6})" y="-0\.5" width="64" height="65"\/>)?((?:<path stroke="#[0-9A-Fa-f]{6}" d="(?:M\d{1,2} \d{1,2}h\d{1,2})+"\/>)*)<\/svg>$/;
const PATH = /<path stroke="(#[0-9A-Fa-f]{6})" d="([^"]+)"\/>/g;
const RUN = /M(\d{1,2}) (\d{1,2})h(\d{1,2})/g;
const CLEAR = 'transparent';
const COLOUR = /^(#[0-9a-f]{6}|transparent)$/;

export function readPicture(svg: string): Picture {
  const doc = DOC.exec(svg.trim());
  if (!doc) throw new Error('not the renderer\'s picture');
  const palette = [doc[1]?.toLowerCase() ?? CLEAR];
  const slot = (colour: string) => {
    const at = palette.indexOf(colour);
    if (at >= 0) return at;
    if (palette.length >= 256) throw new Error('too many colours');
    return palette.push(colour) - 1;
  };
  const px = new Uint8Array(PIXELS);
  for (const path of doc[2].matchAll(PATH)) {
    const index = slot(path[1].toLowerCase());
    for (const r of path[2].matchAll(RUN)) {
      const x = Number(r[1]), y = Number(r[2]), n = Number(r[3]);
      if (y >= SIDE || n < 1 || x + n > SIDE) throw new Error('a run leaves the grid');
      px.fill(index, y * SIDE + x, y * SIDE + x + n);
    }
  }
  return { palette, px };
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function encodePicture(p: Picture): PictureJson {
  return { palette: p.palette, px: toBase64(p.px) };
}

/** A picture as it came over the wire or out of the cache; refused unless every part is what it should be. */
export function decodePicture(json: unknown): Picture {
  const j = json as PictureJson | null;
  if (!j || typeof j !== 'object' || !Array.isArray(j.palette) || typeof j.px !== 'string') throw new Error('not a picture');
  if (j.palette.length < 1 || j.palette.length > 256 || !j.palette.every((c) => typeof c === 'string' && COLOUR.test(c))) throw new Error('bad palette');
  let px: Uint8Array;
  try { px = fromBase64(j.px); } catch { throw new Error('bad pixels'); }
  if (px.length !== PIXELS || px.some((i) => i >= j.palette.length)) throw new Error('bad pixels');
  return { palette: j.palette, px };
}

const isPicks = (list: unknown, max: number) =>
  Array.isArray(list) && list.length <= max && list.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff);

/** A saved version as it came over the wire; null unless every part is one the site can load and save. */
export function parseSaved(json: unknown): Saved | null {
  const s = json as Saved | null | undefined;
  if (!s || typeof s !== 'object') return null;
  if (!Number.isInteger(s.palette) || !BOOA_PALETTES[s.palette] || !LEVELS.some((n) => n === s.levels)) return null;
  if (typeof s.bg !== 'string' || !/^([0-9A-Fa-f]{6}|transparent)?$/.test(s.bg)) return null;
  if (typeof s.paint !== 'string' || !/^0x([0-9a-f]{4}){0,4096}$/.test(s.paint)) return null;
  if (!Number.isInteger(s.keep) || s.keep < 0 || s.keep > 15 || typeof s.vibe !== 'string' || new TextEncoder().encode(s.vibe).length > LIMITS.vibeBytes) return null;
  if (!isPicks(s.personality, LIMITS.personality) || !isPicks(s.boundaries, LIMITS.boundaries) || !isPicks(s.skills, LIMITS.skills) || !isPicks(s.domains, LIMITS.domains)) return null;
  const { palette, levels, bg, paint, keep, vibe, personality, boundaries, skills, domains } = s;
  return { palette, levels, bg, paint, keep, vibe, personality, boundaries, skills, domains };
}

/** Paint is one contract; the look with its words and traits is the other, saved and restored as one. */
export function sameSaved(a: Saved, b: Saved, part: 'look' | 'paint'): boolean {
  if (part === 'paint') return a.paint === b.paint;
  const key = (s: Saved) => JSON.stringify([s.palette, s.levels, s.bg.toLowerCase(), s.keep, s.vibe, s.personality, s.boundaries, s.skills, s.domains]);
  return key(a) === key(b);
}

/**
 * Why a version cannot be loaded into the editor now, or null when it can. Each argument is the whole editor
 * as one string; `loaded` is the version last loaded there. Replacing that loses nothing, while changes made
 * by hand and never saved exist nowhere else.
 */
export function whyNotRestore(target: string, { saved, editing, loaded }: { saved: string; editing: string; loaded: string | null }): string | null {
  if (editing === saved) return target === saved ? 'This is what it has now' : null;
  return editing === loaded ? null : 'You have unsaved changes. Save or discard them first';
}

/** Which pixels differ between two pictures, by colour. */
export function changedPixels(before: Picture, after: Picture): { count: number; mask: Uint8Array } {
  const mask = new Uint8Array(PIXELS);
  let count = 0;
  for (let i = 0; i < PIXELS; i++) {
    if (before.palette[before.px[i]] !== after.palette[after.px[i]]) { mask[i] = 1; count++; }
  }
  return { count, mask };
}

export type RewindAction = 'set' | 'clear' | 'flag' | 'unflag';
export type RewindChange = { part: 'paint' | 'look'; action: RewindAction; block: number; at: number | null; tx: string };
export type RewindStep = {
  /** `words`: only words or traits changed, so the picture is the one before it. */
  kind: 'original' | 'paint' | 'look' | 'words';
  action: RewindAction | null;
  block: number | null;
  at: number | null;
  tx: string | null;
  /** Pixels that differ from the step before; 0 for the original. */
  pixels: number;
  picture: Picture;
  /** Null in an answer kept from before these were sent. */
  saved: Saved | null;
};

/**
 * The steps of one BOOA, oldest first. `at(block, painted)` gives the picture and what was saved as they stood
 * at that block; `painted` is false before the first paint, when there is none to read.
 * A change that left everything as it was is not a step. Nothing from before a moderation flag is
 * read or shown: what was flagged does not come back through its history.
 */
export async function buildRewind(
  changes: RewindChange[],
  original: Picture,
  at: (block: number, painted: boolean) => Promise<{ picture: Picture; saved: Saved }>,
  historyComplete = true,
): Promise<{ steps: RewindStep[]; complete: boolean }> {
  const flaggedAt = Math.max(0, ...changes.filter((c) => c.action === 'flag').map((c) => c.block));
  const byBlock = new Map<number, RewindChange>();
  for (const c of changes) {
    if (c.block < flaggedAt) continue;
    const kept = byBlock.get(c.block);
    if (!kept || (kept.part === 'look' && c.part === 'paint')) byBlock.set(c.block, c);
  }
  const blocks = [...byBlock.keys()].sort((a, b) => a - b);
  const shown = blocks.slice(-MAX_STEPS);

  const steps: RewindStep[] = [{ kind: 'original', action: null, block: null, at: null, tx: null, pixels: 0, picture: original, saved: ORIGINAL }];
  const firstPaint = Math.min(...changes.filter((c) => c.part === 'paint').map((c) => c.block));
  for (const block of shown) {
    const { picture, saved } = await at(block, block >= firstPaint);
    const last = steps[steps.length - 1];
    const { count } = changedPixels(last.picture, picture);
    if (count === 0 && last.saved && sameSaved(last.saved, saved, 'look') && sameSaved(last.saved, saved, 'paint')) continue;
    const c = byBlock.get(block)!;
    steps.push({ kind: count === 0 ? 'words' : c.part, action: c.action, block, at: c.at, tx: c.tx, pixels: count, picture, saved });
  }
  return { steps, complete: historyComplete && shown.length === blocks.length };
}

export function stepLabel(step: Pick<RewindStep, 'kind' | 'action'>): string {
  if (step.kind === 'original') return 'Original';
  const part = { paint: 'Paint', look: 'Look', words: 'Words' }[step.kind];
  if (step.action === 'clear') return `${part} cleared`;
  if (step.action === 'flag') return `${part} hidden`;
  if (step.action === 'unflag') return `${part} back`;
  return part;
}

export function stepHeadline(id: number, step: Pick<RewindStep, 'kind' | 'action' | 'pixels'>): string {
  if (step.kind === 'original') return `BOOA #${id} · ORIGINAL`;
  const what = step.action === 'set' ? (step.kind === 'paint' ? 'REPAINTED' : 'NEW LOOK') : stepLabel(step).toUpperCase();
  return `BOOA #${id} ${what} · ${step.pixels.toLocaleString('en-US')} ${step.pixels === 1 ? 'PIXEL' : 'PIXELS'}`;
}

export function shortDate(at: number | null): string {
  if (at === null) return '';
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** A step's card: the new picture large on the left, the one before and the difference stacked on the right. */
export function stepSlots(size: SizeId): [Slot, Slot, Slot] {
  const { w: W, h: H } = SIZES[size];
  const { margin, head, foot } = sheetLayout(1, size, { eyebrow: true, brand: true });
  const gap = Math.round(margin * 0.5);
  const small = Math.floor(Math.min((W - 2 * margin - 2 * gap) / 3, (H - 2 * margin - head - foot - gap) / 2));
  const big = small * 2 + gap;
  const x = (W - big - gap - small) / 2;
  const y = margin + head + (H - 2 * margin - head - foot - big) / 2;
  return [
    { x, y, w: big, h: big },
    { x: x + big + gap, y, w: small, h: small },
    { x: x + big + gap, y: y + small + gap, w: small, h: small },
  ];
}
