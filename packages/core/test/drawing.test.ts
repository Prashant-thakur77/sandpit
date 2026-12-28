import { describe, expect, it } from 'vitest';
import { checkDrawing, drawingPatch, drawingPath, newestDrawing } from '../src/drawing.js';
import { allowed } from '../src/carry.js';
import { cat } from './fixtures.js';

const PNG_1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function pngHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}
function jpeg(width: number, height: number, total = 64): Uint8Array {
  const b = new Uint8Array(total);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255]);
  return b;
}

describe('checkDrawing', () => {
  it('reads a PNG and a JPEG by header', () => {
    expect(checkDrawing(PNG_1)).toEqual({ ok: true, kind: 'png', width: 1, height: 1 });
    expect(checkDrawing(jpeg(640, 480))).toEqual({ ok: true, kind: 'jpeg', width: 640, height: 480 });
  });

  it('refuses what is too wide, too big, not a picture or cut off', () => {
    expect(checkDrawing(pngHeader(2000, 10))).toEqual({ ok: false, why: 'too-wide' });
    expect(checkDrawing(jpeg(10, 10, 2097153))).toEqual({ ok: false, why: 'too-big' });
    expect(checkDrawing(new TextEncoder().encode('%PDF-1.7 not a picture'))).toEqual({ ok: false, why: 'not-image' });
    expect(checkDrawing(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2]))).toEqual({ ok: false, why: 'unreadable' });
    expect(checkDrawing(new Uint8Array(0))).toEqual({ ok: false, why: 'not-image' });
  });
});

describe('drawing names and patches', () => {
  it('names the stored file from the folder name and the dot id, on the carry list', () => {
    expect(drawingPath('sample-dragon.png', 7)).toBe('drawings/sample-dragon-7.png');
    expect(drawingPath('My Big DRAGON!!.JPG', 12)).toBe('drawings/my-big-dragon-12.png');
    expect(drawingPath('???.png', 3)).toBe('drawings/drawing-3.png');
    for (const name of ['sample-dragon.png', 'My Big DRAGON!!.JPG', '???.png', `${'x'.repeat(90)}.png`]) expect(allowed(drawingPath(name, 99))).toBe(true);
  });

  it('takes the newest drawing', () => {
    expect(newestDrawing([])).toBeNull();
    expect(newestDrawing([{ at: '2026-12-28T10:00:00Z', name: 'a.png' }, { at: '2026-12-29T10:00:00Z', name: 'b.png' }])?.name).toBe('b.png');
  });

  it('patches the hero, or a thing by id, and nothing that is not in the game', () => {
    const game = cat();
    expect(drawingPatch(game, undefined, 'drawings/d-1.png')).toEqual([
      { op: 'replace', path: '/hero/shape', value: 'drawing' },
      { op: 'add', path: '/hero/drawing', value: 'drawings/d-1.png' },
    ]);
    game.hero.drawing = 'drawings/old.png';
    expect(drawingPatch(game, 'hero', 'drawings/d-2.png')?.[1]?.op).toBe('replace');
    const thing = game.things[0];
    expect(thing).toBeDefined();
    expect(drawingPatch(game, thing?.id, 'drawings/d-3.png')?.[0]).toEqual({ op: 'replace', path: '/things/0/shape', value: 'drawing' });
    expect(drawingPatch(game, 'no-such-thing', 'drawings/d-3.png')).toBeNull();
  });
});
