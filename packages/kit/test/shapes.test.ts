import { describe, expect, it } from 'vitest';
import { SHAPES, drawShape } from '../src/index.js';
import type { Pen } from '../src/index.js';

// A canvas stand-in that counts every call.
function recorder(): { pen: Pen; calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const values: Record<string, unknown> = {};
  const pen = new Proxy({}, {
    get(_target, name: string) {
      if (name in values) return values[name];
      return (..._args: unknown[]) => {
        calls[name] = (calls[name] ?? 0) + 1;
      };
    },
    set(_target, name: string, value) {
      values[name] = value;
      return true;
    },
  }) as unknown as Pen;
  return { pen, calls };
}

describe('drawShape', () => {
  it('draws each of the 16 shapes with at least one fill (K21)', () => {
    for (const shape of SHAPES) {
      const { pen, calls } = recorder();
      expect(() => drawShape(pen, shape, 10, 20, 48, 48, 'orange', { time: 1.3 })).not.toThrow();
      expect(calls['fill'] ?? 0, shape).toBeGreaterThan(0);
      expect(calls['save']).toBe(1);
      expect(calls['restore']).toBe(1);
      expect(calls['drawImage'] ?? 0, shape).toBe(0);
    }
  });

  it('draws shapes in odd box sizes and with hex colours', () => {
    for (const shape of SHAPES) {
      const { pen } = recorder();
      expect(() => drawShape(pen, shape, 0, 0, 800, 8, '#12ab9f')).not.toThrow();
      expect(() => drawShape(pen, shape, 0, 0, 8, 450, 'no-such-colour')).not.toThrow();
    }
  });

  it('falls back to a box when a drawing has no image', () => {
    const { pen, calls } = recorder();
    drawShape(pen, 'drawing', 0, 0, 40, 40, 'blue', { image: null });
    expect(calls['drawImage'] ?? 0).toBe(0);
    expect(calls['rect']).toBeGreaterThan(0);
    expect(calls['fill']).toBeGreaterThan(0);
  });

  it('draws the image when a drawing has one, keeping its ratio', () => {
    const seen: number[][] = [];
    const { pen } = recorder();
    (pen as unknown as { drawImage: unknown }).drawImage = (_img: unknown, ...rest: number[]) => {
      seen.push(rest);
    };
    drawShape(pen, 'drawing', 0, 0, 40, 40, 'blue', { image: { source: {}, width: 200, height: 100 } });
    expect(seen).toEqual([[0, 10, 40, 20]]);
  });

  it('mirrors a facing shape when flipped and leaves others alone', () => {
    const a = recorder();
    drawShape(a.pen, 'cat', 0, 0, 48, 48, 'orange', { flip: true });
    expect(a.calls['scale']).toBe(1);
    const b = recorder();
    drawShape(b.pen, 'box', 0, 0, 48, 48, 'orange', { flip: true });
    expect(b.calls['scale'] ?? 0).toBe(0);
  });
});
