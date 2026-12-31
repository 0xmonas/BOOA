import { describe, expect, it } from 'vitest';
import { SIZES } from '@/lib/banner';
import { MAX_STEPS, ORIGINAL, buildRewind, changedPixels, decodePicture, encodePicture, parseSaved, readPicture, sameSaved, shortDate, stepHeadline, stepLabel, stepSlots, whyNotRestore, type Picture, type Saved } from '@/lib/rewind';

const svg = (body: string, ground = '#000000') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -0.5 64 64" shape-rendering="crispEdges"><rect fill="${ground}" y="-0.5" width="64" height="65"/>${body}</svg>`;
const run = (colour: string, d: string) => `<path stroke="${colour}" d="${d}"/>`;

const colourAt = (p: Picture, x: number, y: number) => p.palette[p.px[y * 64 + x]];

describe('readPicture', () => {
  it('reads the renderer\'s own SVG into 64 by 64 pixels', () => {
    const p = readPicture(svg(run('#FF0000', 'M2 3h4M0 63h64') + run('#00ff00', 'M5 3h1')));
    expect(p.px).toHaveLength(4096);
    expect(colourAt(p, 0, 0)).toBe('#000000');
    expect(colourAt(p, 2, 3)).toBe('#ff0000');
    expect(colourAt(p, 5, 3)).toBe('#00ff00');
    expect(colourAt(p, 6, 3)).toBe('#000000');
    expect(colourAt(p, 63, 63)).toBe('#ff0000');
  });

  it('reads a picture without a ground as one on a transparent ground', () => {
    const p = readPicture(svg(run('#FF0000', 'M2 3h4')).replace(/<rect[^>]*>/, ''));
    expect(colourAt(p, 0, 0)).toBe('transparent');
    expect(colourAt(p, 2, 3)).toBe('#ff0000');
    expect(decodePicture(encodePicture(p)).palette).toEqual(['transparent', '#ff0000']);
  });

  it.each([
    ['a script', svg('<script>alert(1)</script>')],
    ['an outside picture', svg('<image href="https://example.com/a.png"/>')],
    ['an extra attribute', svg('<path stroke="#ffffff" onload="x()" d="M0 0h1"/>')],
    ['a named colour', svg(run('red', 'M0 0h1'))],
    ['a curve', svg(run('#ffffff', 'M0 0c1 1 2 2 3 3'))],
    ['text after the drawing', `${svg('')}<p>hi</p>`],
    ['another size', svg('').replace('0 -0.5 64 64', '0 0 640 640')],
  ])('refuses %s', (_, doc) => {
    expect(() => readPicture(doc)).toThrow();
  });

  it('refuses a run that leaves the grid', () => {
    expect(() => readPicture(svg(run('#ffffff', 'M60 0h9')))).toThrow();
    expect(() => readPicture(svg(run('#ffffff', 'M0 64h1')))).toThrow();
  });
});

describe('encodePicture and decodePicture', () => {
  it('bring a picture back unchanged', () => {
    const p = readPicture(svg(run('#ff0000', 'M2 3h4') + run('#0000ff', 'M10 10h20')));
    const back = decodePicture(encodePicture(p));
    expect(back.palette).toEqual(p.palette);
    expect([...back.px]).toEqual([...p.px]);
  });

  it.each([
    ['no pixels', { palette: ['#000000'], px: '' }],
    ['a colour that is not a colour', { palette: ['javascript:1'], px: Buffer.alloc(4096).toString('base64') }],
    ['a pixel pointing past the palette', { palette: ['#000000'], px: Buffer.alloc(4096, 3).toString('base64') }],
    ['something that is not a picture', 'nope'],
  ])('refuses %s', (_, bad) => {
    expect(() => decodePicture(bad)).toThrow();
  });
});

describe('changedPixels', () => {
  it('counts and marks what differs, by colour and not by palette order', () => {
    const a = readPicture(svg(run('#ff0000', 'M0 0h2')));
    const b = readPicture(svg(run('#00ff00', 'M5 5h1') + run('#ff0000', 'M0 0h2M1 1h3')));
    const { count, mask } = changedPixels(a, b);
    expect(count).toBe(4);
    expect(mask[0]).toBe(0);
    expect(mask[64 + 1]).toBe(1);
    expect(mask[5 * 64 + 5]).toBe(1);
  });
});

type Change = Parameters<typeof buildRewind>[0][number];
const change = (block: number, part: 'paint' | 'look', action: Change['action'] = 'set'): Change => ({ part, action, block, at: block * 1000, tx: `0x${block}` });

const original = readPicture(svg(''));
const painted = (n: number) => readPicture(svg(n ? run('#ffffff', `M0 0h${n}`) : ''));
const lookAt = (n: number): Saved => ({ ...ORIGINAL, palette: n % 10 });
const reader = (byBlock: Record<number, Picture>) => {
  const asked: number[] = [];
  return { asked, at: async (block: number) => { asked.push(block); return { picture: byBlock[block], saved: lookAt(block) }; } };
};

describe('buildRewind', () => {
  it('starts at the original and goes forward, one step per change that altered the picture', async () => {
    const r = { at: async (block: number) => ({ picture: painted(block === 30 ? 8 : 3), saved: ORIGINAL }) };
    const out = await buildRewind([change(30, 'paint'), change(20, 'look'), change(10, 'paint')], original, r.at);
    expect(out.steps.map((s) => [s.kind, s.block, s.pixels])).toEqual([['original', null, 0], ['paint', 10, 3], ['paint', 30, 5]]);
    expect(out.complete).toBe(true);
  });

  it('is only the original for a BOOA nobody changed', async () => {
    const out = await buildRewind([], original, reader({}).at);
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0].kind).toBe('original');
  });

  it('never shows a picture from before it was flagged', async () => {
    const r = reader({ 10: painted(40), 20: painted(0), 30: painted(5) });
    const out = await buildRewind([change(10, 'paint'), change(20, 'paint', 'flag'), change(30, 'paint')], original, r.at);
    expect(r.asked).not.toContain(10);
    expect(out.steps.map((s) => s.block)).toEqual([null, 30]);
  });

  it('reads a block once when several changes share it', async () => {
    const r = reader({ 10: painted(2) });
    const out = await buildRewind([change(10, 'look'), change(10, 'paint')], original, r.at);
    expect(r.asked).toEqual([10]);
    expect(out.steps[1].kind).toBe('paint');
  });

  it('keeps the newest changes when there are too many and says the list is cut', async () => {
    const blocks = Array.from({ length: MAX_STEPS + 5 }, (_, i) => i + 1);
    const r = reader(Object.fromEntries(blocks.map((b) => [b, painted(1 + (b % 60))])));
    const out = await buildRewind(blocks.map((b) => change(b, 'paint')), original, r.at);
    expect(r.asked).toHaveLength(MAX_STEPS);
    expect(Math.min(...r.asked)).toBe(6);
    expect(out.complete).toBe(false);
  });

  it('gives each step the settings it was drawn with, and the original its own', async () => {
    const out = await buildRewind([change(11, 'look'), change(12, 'look')], original, reader({ 11: painted(3), 12: painted(8) }).at);
    expect(out.steps.map((s) => s.saved)).toEqual([ORIGINAL, lookAt(11), lookAt(12)]);
  });

  it('keeps the look that was left when an earlier one is used again', async () => {
    const r = reader({ 10: painted(3), 20: painted(8), 30: painted(3) });
    const out = await buildRewind([change(10, 'look'), change(20, 'look'), change(30, 'look')], original, r.at);
    expect(out.steps.map((s) => s.block)).toEqual([null, 10, 20, 30]);
  });

  it('has room for the busiest BOOA to use its looks again for a long time', () => {
    expect(MAX_STEPS).toBeGreaterThanOrEqual(60);
  });

  it('keeps a save that changed only words, so going back never loses the words it had', async () => {
    const at = async (block: number) => ({ picture: painted(3), saved: { ...ORIGINAL, vibe: block === 10 ? '' : 'sharp' } });
    const out = await buildRewind([change(10, 'look'), change(20, 'look'), change(30, 'look')], original, at);
    expect(out.steps.map((s) => [s.kind, s.block, s.pixels, s.saved?.vibe])).toEqual([['original', null, 0, ''], ['look', 10, 3, ''], ['words', 20, 0, 'sharp']]);
  });

  it('says whether paint can exist at a block, so it is not asked for before the first', async () => {
    const asked: [number, boolean][] = [];
    const at = async (block: number, painted_: boolean) => { asked.push([block, painted_]); return { picture: painted(block), saved: ORIGINAL }; };
    await buildRewind([change(10, 'look'), change(20, 'paint'), change(30, 'look')], original, at);
    expect(asked).toEqual([[10, false], [20, true], [30, true]]);
  });

  it('passes on that the history itself was cut', async () => {
    const out = await buildRewind([], original, reader({}).at, false);
    expect(out.complete).toBe(false);
  });
});

describe('stepLabel', () => {
  it('names a step in a word or two', () => {
    expect(stepLabel({ kind: 'original', action: null })).toBe('Original');
    expect(stepLabel({ kind: 'paint', action: 'set' })).toBe('Paint');
    expect(stepLabel({ kind: 'look', action: 'set' })).toBe('Look');
    expect(stepLabel({ kind: 'paint', action: 'clear' })).toBe('Paint cleared');
    expect(stepLabel({ kind: 'look', action: 'flag' })).toBe('Look hidden');
    expect(stepLabel({ kind: 'paint', action: 'unflag' })).toBe('Paint back');
    expect(stepLabel({ kind: 'words', action: 'set' })).toBe('Words');
  });
});

describe('stepHeadline', () => {
  it('says what happened to which BOOA and how much of it changed', () => {
    expect(stepHeadline(1357, { kind: 'paint', action: 'set', pixels: 1575 })).toBe('BOOA #1357 REPAINTED · 1,575 PIXELS');
    expect(stepHeadline(1357, { kind: 'look', action: 'set', pixels: 4096 })).toBe('BOOA #1357 NEW LOOK · 4,096 PIXELS');
    expect(stepHeadline(7, { kind: 'paint', action: 'clear', pixels: 1 })).toBe('BOOA #7 PAINT CLEARED · 1 PIXEL');
    expect(stepHeadline(7, { kind: 'original', action: null, pixels: 0 })).toBe('BOOA #7 · ORIGINAL');
  });
});

describe('shortDate', () => {
  it('writes a day the same way everywhere, in UTC', () => {
    expect(shortDate(Date.UTC(2026, 11, 17, 23, 38))).toBe('Dec 17, 2026');
    expect(shortDate(null)).toBe('');
  });
});

describe('stepSlots', () => {
  it('sets the new picture large and the old one and the difference beside it, as tall together', () => {
    const [after, before, changed] = stepSlots('square');
    const { w, h } = SIZES.square;
    expect(after.w).toBe(after.h);
    expect(before.w).toBe(changed.w);
    expect(before.y).toBe(after.y);
    expect(changed.y + changed.h).toBe(after.y + after.h);
    expect(before.x + before.w).toBe(w - after.x);
    expect(after.y).toBeCloseTo(h - (after.y + after.h), 5);
  });

  it('has room over each picture for a label set outside it', () => {
    const room = 22;
    const [after, before, changed] = stepSlots('square');
    expect(changed.y - room).toBeGreaterThanOrEqual(before.y + before.h);
    expect(after.y - room).toBeGreaterThanOrEqual(48 + 52);
    expect(changed.y + changed.h).toBe(after.y + after.h);
  });
});

describe('parseSaved', () => {
  const saved: Saved = { palette: 6, levels: 4, bg: '1D2B53', paint: '0x001f002f', keep: 1, vibe: 'Şşş, "calm"', personality: [1, 4], boundaries: [], skills: [7], domains: [] };
  it('takes a version as the site sends it', () => {
    expect(parseSaved(saved)).toEqual(saved);
    expect(parseSaved({ ...saved, bg: 'transparent' })?.bg).toBe('transparent');
    expect(parseSaved(ORIGINAL)).toEqual(ORIGINAL);
  });

  it.each([
    ['nothing, as an answer kept before these were sent', undefined],
    ['a palette that does not exist', { ...saved, palette: 99 }],
    ['a tone count that does not exist', { ...saved, levels: 5 }],
    ['a background that is not a colour', { ...saved, bg: 'url(x)' }],
    ['paint that is not whole entries', { ...saved, paint: '0x001' }],
    ['words that are too long', { ...saved, vibe: 'ş'.repeat(101) }],
    ['picks that are not numbers', { ...saved, skills: ['a'] }],
    ['too many picks', { ...saved, personality: [1, 2, 3, 4, 5, 6, 7] }],
  ])('refuses %s', (_, bad) => {
    expect(parseSaved(bad)).toBeNull();
  });
});

describe('sameSaved', () => {
  it('tells the look with its words apart from the paint', () => {
    const a: Saved = { ...ORIGINAL, bg: '1D2B53' };
    expect(sameSaved(a, { ...a, bg: '1d2b53', paint: '0x001f' }, 'look')).toBe(true);
    expect(sameSaved(a, { ...a, paint: '0x001f' }, 'paint')).toBe(false);
    expect(sameSaved(a, { ...a, vibe: 'x' }, 'look')).toBe(false);
    expect(sameSaved(a, { ...a, vibe: 'x' }, 'paint')).toBe(true);
  });
});

describe('whyNotRestore', () => {
  it('lets an earlier version be loaded when nothing is waiting to be saved', () => {
    expect(whyNotRestore('old', { saved: 'now', editing: 'now', loaded: null })).toBeNull();
  });

  it('says so when it already is that version', () => {
    expect(whyNotRestore('now', { saved: 'now', editing: 'now', loaded: null })).toMatch(/now/i);
  });

  it('does not throw away changes made here and never saved', () => {
    expect(whyNotRestore('old', { saved: 'now', editing: 'mine', loaded: null })).toMatch(/unsaved/i);
    expect(whyNotRestore('older', { saved: 'now', editing: 'mine', loaded: 'old' })).toMatch(/unsaved/i);
  });

  it('lets the holder go from one earlier version to another without saving', () => {
    expect(whyNotRestore('older', { saved: 'now', editing: 'old', loaded: 'old' })).toBeNull();
    expect(whyNotRestore('now', { saved: 'now', editing: 'old', loaded: 'old' })).toBeNull();
  });
});
