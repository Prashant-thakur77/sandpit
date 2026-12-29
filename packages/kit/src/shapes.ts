// The shapes, each drawn by code inside the box (x, y, w, h).
// Points below are fractions of the box: (0,0) top left, (1,1) bottom right.

import { COLORS, shade, tint, toHex } from './colors.js';
import type { Shape } from './types.js';

// The part of a 2D canvas context that the shapes use.
export interface Pen {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  lineCap: unknown;
  lineJoin: unknown;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, from: number, to: number, counter?: boolean): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, from: number, to: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  fill(): void;
  stroke(): void;
  // Only called for the drawing shape, with a loaded image.
  drawImage(image: never, x: number, y: number, w: number, h: number): void;
}

export interface DrawOptions {
  // Seconds, for shapes that move on their own (the coin spins).
  time?: number;
  // Mirror shapes that face a way.
  flip?: boolean;
  // A loaded image for the drawing shape, with its natural size.
  image?: { source: unknown; width: number; height: number } | null;
}

export const FACING_SHAPES: readonly Shape[] = ['cat', 'dog', 'dragon', 'bird', 'fish', 'drawing', 'bee'];

const TAU = Math.PI * 2;

// Small helpers bound to one box.
class Brush {
  readonly dark: string;
  constructor(
    readonly pen: Pen,
    readonly w: number,
    readonly h: number,
    readonly c: string,
  ) {
    this.dark = shade(c, 0.7);
  }

  get unit(): number {
    return Math.min(this.w, this.h);
  }

  private paint(color: string | null, outline: boolean): void {
    const pen = this.pen;
    if (color !== null) {
      pen.fillStyle = color;
      pen.fill();
    }
    if (outline) {
      pen.strokeStyle = this.dark;
      pen.lineWidth = 2;
      pen.stroke();
    }
  }

  poly(points: [number, number][], color: string, outline = true): void {
    const pen = this.pen;
    pen.beginPath();
    points.forEach(([px, py], i) => {
      if (i === 0) pen.moveTo(px * this.w, py * this.h);
      else pen.lineTo(px * this.w, py * this.h);
    });
    pen.closePath();
    this.paint(color, outline);
  }

  rect(x0: number, y0: number, x1: number, y1: number, color: string, outline = true): void {
    const pen = this.pen;
    pen.beginPath();
    pen.rect(x0 * this.w, y0 * this.h, (x1 - x0) * this.w, (y1 - y0) * this.h);
    this.paint(color, outline);
  }

  roundRect(x0: number, y0: number, x1: number, y1: number, corner: number, color: string, outline = true): void {
    const pen = this.pen;
    const ax = x0 * this.w;
    const ay = y0 * this.h;
    const bx = x1 * this.w;
    const by = y1 * this.h;
    const r = Math.min(corner * this.unit, (bx - ax) / 2, (by - ay) / 2);
    pen.beginPath();
    pen.moveTo(ax + r, ay);
    pen.lineTo(bx - r, ay);
    pen.quadraticCurveTo(bx, ay, bx, ay + r);
    pen.lineTo(bx, by - r);
    pen.quadraticCurveTo(bx, by, bx - r, by);
    pen.lineTo(ax + r, by);
    pen.quadraticCurveTo(ax, by, ax, by - r);
    pen.lineTo(ax, ay + r);
    pen.quadraticCurveTo(ax, ay, ax + r, ay);
    pen.closePath();
    this.paint(color, outline);
  }

  // A circle whose radius is a fraction of the smaller side.
  circle(cx: number, cy: number, r: number, color: string, outline = true): void {
    const pen = this.pen;
    pen.beginPath();
    pen.arc(cx * this.w, cy * this.h, Math.max(0.5, r * this.unit), 0, TAU);
    this.paint(color, outline);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: string, outline = true, rotation = 0): void {
    const pen = this.pen;
    pen.beginPath();
    pen.ellipse(cx * this.w, cy * this.h, Math.max(0.5, rx * this.w), Math.max(0.5, ry * this.h), rotation, 0, TAU);
    this.paint(color, outline);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: string, width = 2): void {
    const pen = this.pen;
    pen.beginPath();
    pen.moveTo(x0 * this.w, y0 * this.h);
    pen.lineTo(x1 * this.w, y1 * this.h);
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.stroke();
  }

  // A white eye with a black pupil.
  eye(cx: number, cy: number): void {
    this.circle(cx, cy, 0.07, COLORS.white, false);
    this.circle(cx, cy, 0.035, '#000000', false);
  }
}

function cat(b: Brush): void {
  const pen = b.pen;
  // Tail first so the body covers its root.
  pen.beginPath();
  pen.moveTo(0.85 * b.w, 0.9 * b.h);
  pen.quadraticCurveTo(1 * b.w, 0.7 * b.h, 0.92 * b.w, 0.5 * b.h);
  pen.strokeStyle = b.c;
  pen.lineWidth = 4;
  pen.lineCap = 'round';
  pen.stroke();
  pen.lineCap = 'butt';
  b.poly([[0.15, 0.4], [0.22, 0.1], [0.4, 0.35]], b.c);
  b.poly([[0.85, 0.4], [0.78, 0.1], [0.6, 0.35]], b.c);
  b.roundRect(0.15, 0.35, 0.85, 1, 0.15, b.c);
  b.eye(0.35, 0.55);
  b.eye(0.65, 0.55);
  b.poly([[0.46, 0.68], [0.54, 0.68], [0.5, 0.74]], b.dark, false);
  b.line(0.3, 0.72, 0.1, 0.68, b.dark, 1);
  b.line(0.3, 0.72, 0.1, 0.78, b.dark, 1);
  b.line(0.7, 0.72, 0.9, 0.68, b.dark, 1);
  b.line(0.7, 0.72, 0.9, 0.78, b.dark, 1);
}

function dog(b: Brush): void {
  b.roundRect(0.15, 0.3, 0.85, 1, 0.15, b.c);
  b.ellipse(0.14, 0.45, 0.09, 0.2, b.dark);
  b.ellipse(0.86, 0.45, 0.09, 0.2, b.dark);
  b.eye(0.37, 0.5);
  b.eye(0.63, 0.5);
  b.ellipse(0.5, 0.72, 0.18, 0.13, COLORS.white, false);
  b.circle(0.5, 0.66, 0.05, '#000000', false);
  b.roundRect(0.46, 0.78, 0.54, 0.9, 0.03, COLORS.rose, false);
}

function robot(b: Brush): void {
  b.line(0.5, 0.25, 0.5, 0.08, b.dark, 2);
  b.circle(0.5, 0.06, 0.05, COLORS.red, false);
  b.rect(0.2, 0.9, 0.4, 1, b.dark, false);
  b.rect(0.6, 0.9, 0.8, 1, b.dark, false);
  b.rect(0.15, 0.25, 0.85, 0.9, b.c);
  b.rect(0.28, 0.38, 0.42, 0.52, COLORS.white, false);
  b.rect(0.58, 0.38, 0.72, 0.52, COLORS.white, false);
  b.rect(0.32, 0.42, 0.38, 0.48, '#000000', false);
  b.rect(0.62, 0.42, 0.68, 0.48, '#000000', false);
  b.rect(0.3, 0.68, 0.7, 0.76, b.dark, false);
  for (const x of [0.4, 0.5, 0.6]) b.line(x, 0.68, x, 0.76, b.c, 1);
}

function blob(b: Brush): void {
  const pen = b.pen;
  const X = (f: number): number => f * b.w;
  const Y = (f: number): number => f * b.h;
  pen.beginPath();
  pen.moveTo(X(0.1), Y(1));
  pen.bezierCurveTo(X(0), Y(0.5), X(0.2), Y(0.1), X(0.5), Y(0.1));
  pen.bezierCurveTo(X(0.8), Y(0.1), X(1), Y(0.5), X(0.9), Y(1));
  // Three bumps along the bottom, right to left.
  const bump = 0.8 / 3;
  for (let i = 0; i < 3; i += 1) {
    const from = 0.9 - i * bump;
    pen.quadraticCurveTo(X(from - bump / 2), Y(1 - 0.12), X(from - bump), Y(1));
  }
  pen.closePath();
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
  b.eye(0.38, 0.5);
  b.eye(0.62, 0.5);
  pen.beginPath();
  pen.arc(X(0.5), Y(0.68), 0.1 * b.unit, 0, Math.PI);
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
}

function dragon(b: Brush): void {
  b.poly([[0.12, 0.7], [0, 0.95], [0.2, 0.85]], b.c);
  b.rect(0.3, 0.9, 0.4, 1, b.dark, false);
  b.rect(0.52, 0.9, 0.62, 1, b.dark, false);
  for (const x of [0.25, 0.4, 0.55]) b.poly([[x - 0.05, 0.4], [x, 0.3], [x + 0.05, 0.4]], b.dark, false);
  b.ellipse(0.45, 0.65, 0.35, 0.3, b.c);
  b.circle(0.75, 0.35, 0.2, b.c);
  b.eye(0.8, 0.3);
  b.circle(0.92, 0.38, 0.02, '#000000', false);
  b.poly([[0.3, 0.5], [0.1, 0.1], [0.55, 0.4]], b.dark);
}

function bird(b: Brush): void {
  b.line(0.45, 0.85, 0.45, 1, b.dark, 2);
  b.line(0.55, 0.85, 0.55, 1, b.dark, 2);
  b.poly([[0.83, 0.5], [1, 0.56], [0.83, 0.63]], COLORS.orange, false);
  b.ellipse(0.5, 0.55, 0.35, 0.3, b.c);
  b.ellipse(0.42, 0.6, 0.18, 0.1, b.dark, false, (-20 * Math.PI) / 180);
  b.eye(0.68, 0.45);
}

function fish(b: Brush): void {
  b.poly([[0.22, 0.5], [0, 0.2], [0, 0.8]], b.c);
  b.poly([[0.5, 0.24], [0.62, 0.05], [0.7, 0.26]], b.dark, false);
  b.ellipse(0.55, 0.5, 0.35, 0.28, b.c);
  b.eye(0.75, 0.42);
  const pen = b.pen;
  pen.beginPath();
  pen.arc(0.6 * b.w, 0.5 * b.h, 0.14 * b.unit, -0.6, 0.6);
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
}

function star(b: Brush): void {
  const points: [number, number][] = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? 0.5 : 0.2;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push([0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
  }
  b.poly(points, b.c);
}

function box(b: Brush): void {
  b.rect(0, 0, 1, 1, b.c);
  b.rect(0, 0, 1, 0.15, tint(b.c, 0.3), false);
}

function ball(b: Brush): void {
  b.ellipse(0.5, 0.5, 0.5, 0.5, b.c);
  const pen = b.pen;
  pen.globalAlpha = 0.6;
  b.circle(0.35, 0.33, 0.1, COLORS.white, false);
  pen.globalAlpha = 1;
}

function tree(b: Brush): void {
  b.rect(0.4, 0.55, 0.6, 1, COLORS.brown);
  b.ellipse(0.3, 0.45, 0.25, 0.25, b.c);
  b.ellipse(0.7, 0.45, 0.25, 0.25, b.c);
  b.ellipse(0.5, 0.3, 0.25, 0.25, b.c);
}

function cloud(b: Brush): void {
  const pen = b.pen;
  const r = 0.3 * b.h;
  for (const [cx, cy] of [[0.25, 0.6], [0.5, 0.4], [0.75, 0.6]] as [number, number][]) {
    pen.beginPath();
    pen.arc(cx * b.w, cy * b.h, r, 0, TAU);
    pen.fillStyle = b.c;
    pen.fill();
  }
  b.roundRect(0.1, 0.5, 0.9, 0.9, 0.2, b.c, false);
}

function coin(b: Brush, time: number): void {
  const pen = b.pen;
  const squash = Math.max(0.15, Math.abs(Math.cos(time * 4)));
  const cx = 0.5 * b.w;
  const cy = 0.5 * b.h;
  pen.beginPath();
  pen.ellipse(cx, cy, 0.5 * b.w * squash, 0.5 * b.h, 0, 0, TAU);
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
  pen.beginPath();
  pen.ellipse(cx, cy, 0.36 * b.w * squash, 0.36 * b.h, 0, 0, TAU);
  pen.stroke();
  pen.beginPath();
  pen.rect(cx - 0.04 * b.w * squash, 0.28 * b.h, 0.08 * b.w * squash, 0.44 * b.h);
  pen.fillStyle = b.dark;
  pen.fill();
}

function flag(b: Brush): void {
  b.rect(0, 0.94, 0.3, 1, COLORS.grey, false);
  b.rect(0.1, 0, 0.2, 1, COLORS.grey, false);
  b.poly([[0.2, 0.05], [0.95, 0.25], [0.2, 0.45]], b.c);
}

function spike(b: Brush): void {
  for (let i = 0; i < 3; i += 1) {
    b.poly([[i / 3, 1], [(i + 0.5) / 3, 0], [(i + 1) / 3, 1]], b.c);
  }
}

function ghost(b: Brush): void {
  const pen = b.pen;
  const X = (f: number): number => f * b.w;
  const Y = (f: number): number => f * b.h;
  pen.beginPath();
  pen.moveTo(X(0.12), Y(1));
  pen.lineTo(X(0.12), Y(0.45));
  pen.bezierCurveTo(X(0.12), Y(-0.05), X(0.88), Y(-0.05), X(0.88), Y(0.45));
  pen.lineTo(X(0.88), Y(1));
  // A wavy hem, right to left.
  for (let i = 0; i < 4; i += 1) {
    const from = 0.88 - i * 0.19;
    pen.quadraticCurveTo(X(from - 0.095), Y(0.82), X(from - 0.19), Y(1));
  }
  pen.closePath();
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
  b.ellipse(0.36, 0.42, 0.07, 0.1, '#000000', false);
  b.ellipse(0.64, 0.42, 0.07, 0.1, '#000000', false);
  b.ellipse(0.5, 0.64, 0.06, 0.07, b.dark, false);
}

function heart(b: Brush): void {
  const pen = b.pen;
  const X = (f: number): number => f * b.w;
  const Y = (f: number): number => f * b.h;
  pen.beginPath();
  pen.moveTo(X(0.5), Y(0.95));
  pen.bezierCurveTo(X(-0.15), Y(0.5), X(0.1), Y(-0.05), X(0.5), Y(0.28));
  pen.bezierCurveTo(X(0.9), Y(-0.05), X(1.15), Y(0.5), X(0.5), Y(0.95));
  pen.closePath();
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
  pen.globalAlpha = 0.6;
  b.circle(0.32, 0.32, 0.07, COLORS.white, false);
  pen.globalAlpha = 1;
}

function rocket(b: Brush): void {
  b.poly([[0.3, 0.7], [0.08, 0.95], [0.3, 0.9]], b.dark, false);
  b.poly([[0.7, 0.7], [0.92, 0.95], [0.7, 0.9]], b.dark, false);
  b.poly([[0.4, 0.9], [0.5, 1], [0.6, 0.9]], COLORS.orange, false);
  b.roundRect(0.3, 0.25, 0.7, 0.9, 0.08, b.c);
  b.poly([[0.3, 0.3], [0.5, 0], [0.7, 0.3]], COLORS.red);
  b.circle(0.5, 0.5, 0.11, COLORS.sky);
}

function mushroom(b: Brush): void {
  b.roundRect(0.36, 0.5, 0.64, 1, 0.08, COLORS.cream);
  const pen = b.pen;
  pen.beginPath();
  pen.moveTo(0.04 * b.w, 0.58 * b.h);
  pen.bezierCurveTo(0.04 * b.w, -0.1 * b.h, 0.96 * b.w, -0.1 * b.h, 0.96 * b.w, 0.58 * b.h);
  pen.closePath();
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
  b.circle(0.3, 0.36, 0.07, COLORS.white, false);
  b.circle(0.55, 0.22, 0.08, COLORS.white, false);
  b.circle(0.74, 0.42, 0.06, COLORS.white, false);
}

function crown(b: Brush): void {
  b.poly([[0.08, 0.9], [0.08, 0.25], [0.3, 0.55], [0.5, 0.1], [0.7, 0.55], [0.92, 0.25], [0.92, 0.9]], b.c);
  b.rect(0.08, 0.75, 0.92, 0.9, b.dark, false);
  b.circle(0.5, 0.62, 0.06, COLORS.red, false);
  b.circle(0.26, 0.66, 0.04, COLORS.blue, false);
  b.circle(0.74, 0.66, 0.04, COLORS.blue, false);
}

function snowman(b: Brush): void {
  b.circle(0.5, 0.72, 0.28, b.c);
  b.circle(0.5, 0.3, 0.2, b.c);
  b.rect(0.34, 0.06, 0.66, 0.14, '#000000', false);
  b.rect(0.4, -0.02, 0.6, 0.1, '#000000', false);
  b.circle(0.43, 0.27, 0.025, '#000000', false);
  b.circle(0.57, 0.27, 0.025, '#000000', false);
  b.poly([[0.5, 0.31], [0.68, 0.35], [0.5, 0.38]], COLORS.orange, false);
  b.circle(0.5, 0.62, 0.03, '#000000', false);
  b.circle(0.5, 0.76, 0.03, '#000000', false);
}

function frog(b: Brush): void {
  b.ellipse(0.2, 0.9, 0.16, 0.08, b.dark, false);
  b.ellipse(0.8, 0.9, 0.16, 0.08, b.dark, false);
  b.ellipse(0.5, 0.65, 0.42, 0.32, b.c);
  b.circle(0.3, 0.3, 0.14, b.c);
  b.circle(0.7, 0.3, 0.14, b.c);
  b.eye(0.3, 0.3);
  b.eye(0.7, 0.3);
  const pen = b.pen;
  pen.beginPath();
  pen.arc(0.5 * b.w, 0.62 * b.h, 0.2 * b.unit, 0.2, Math.PI - 0.2);
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
}

function bunny(b: Brush): void {
  b.ellipse(0.36, 0.22, 0.09, 0.22, b.c);
  b.ellipse(0.64, 0.22, 0.09, 0.22, b.c);
  b.ellipse(0.36, 0.24, 0.04, 0.14, COLORS.rose, false);
  b.ellipse(0.64, 0.24, 0.04, 0.14, COLORS.rose, false);
  b.roundRect(0.18, 0.4, 0.82, 1, 0.2, b.c);
  b.eye(0.37, 0.6);
  b.eye(0.63, 0.6);
  b.circle(0.5, 0.72, 0.035, COLORS.rose, false);
  b.rect(0.45, 0.78, 0.55, 0.88, COLORS.white, false);
}

function bee(b: Brush): void {
  const pen = b.pen;
  pen.globalAlpha = 0.7;
  b.ellipse(0.4, 0.25, 0.14, 0.2, COLORS.white, false, -0.4);
  b.ellipse(0.6, 0.25, 0.14, 0.2, COLORS.white, false, 0.4);
  pen.globalAlpha = 1;
  b.poly([[0.12, 0.6], [0, 0.55], [0.12, 0.5]], '#000000', false);
  b.ellipse(0.5, 0.6, 0.38, 0.27, b.c);
  b.rect(0.36, 0.36, 0.44, 0.84, '#000000', false);
  b.rect(0.54, 0.35, 0.62, 0.85, '#000000', false);
  b.eye(0.76, 0.52);
}

function flower(b: Brush): void {
  b.line(0.5, 0.5, 0.5, 1, COLORS.green, 3);
  b.ellipse(0.66, 0.82, 0.14, 0.06, COLORS.green, false, -0.5);
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3;
    b.circle(0.5 + 0.2 * Math.cos(a) * (b.unit / b.w), 0.32 + 0.2 * Math.sin(a) * (b.unit / b.h), 0.13, b.c);
  }
  b.circle(0.5, 0.32, 0.11, COLORS.yellow);
}

function apple(b: Brush): void {
  b.line(0.5, 0.25, 0.56, 0.06, COLORS.brown, 3);
  b.ellipse(0.68, 0.14, 0.13, 0.06, COLORS.green, false, -0.5);
  b.ellipse(0.36, 0.6, 0.3, 0.38, b.c);
  b.ellipse(0.64, 0.6, 0.3, 0.38, b.c);
  b.ellipse(0.5, 0.62, 0.3, 0.34, b.c, false);
  const pen = b.pen;
  pen.globalAlpha = 0.6;
  b.circle(0.3, 0.45, 0.07, COLORS.white, false);
  pen.globalAlpha = 1;
}

function sun(b: Brush, time: number): void {
  const turn = time * 0.5;
  for (let i = 0; i < 8; i += 1) {
    const a = turn + (i * Math.PI) / 4;
    const kx = b.unit / b.w;
    const ky = b.unit / b.h;
    b.line(0.5 + 0.34 * Math.cos(a) * kx, 0.5 + 0.34 * Math.sin(a) * ky, 0.5 + 0.5 * Math.cos(a) * kx, 0.5 + 0.5 * Math.sin(a) * ky, b.c, 3);
  }
  b.circle(0.5, 0.5, 0.3, b.c);
}

function moon(b: Brush): void {
  const pen = b.pen;
  const r = 0.45 * b.unit;
  const cx = 0.5 * b.w;
  const cy = 0.5 * b.h;
  pen.beginPath();
  pen.arc(cx, cy, r, 0.6, TAU - 0.6);
  pen.quadraticCurveTo(cx - 0.1 * b.unit, cy, cx + r * Math.cos(0.6), cy + r * Math.sin(0.6));
  pen.closePath();
  pen.fillStyle = b.c;
  pen.fill();
  pen.strokeStyle = b.dark;
  pen.lineWidth = 2;
  pen.stroke();
}

function rock(b: Brush): void {
  b.poly([[0.05, 1], [0, 0.6], [0.2, 0.2], [0.55, 0.05], [0.9, 0.3], [1, 0.75], [0.95, 1]], b.c);
  b.line(0.3, 0.4, 0.45, 0.6, b.dark, 2);
  b.line(0.62, 0.3, 0.7, 0.5, b.dark, 2);
}

function gem(b: Brush): void {
  b.poly([[0.5, 1], [0.02, 0.38], [0.25, 0.05], [0.75, 0.05], [0.98, 0.38]], b.c);
  b.poly([[0.25, 0.05], [0.75, 0.05], [0.62, 0.38], [0.38, 0.38]], tint(b.c, 0.45), false);
  b.line(0.02, 0.38, 0.98, 0.38, b.dark, 1);
  b.line(0.38, 0.38, 0.5, 1, b.dark, 1);
  b.line(0.62, 0.38, 0.5, 1, b.dark, 1);
}

function house(b: Brush): void {
  b.rect(0.12, 0.45, 0.88, 1, b.c);
  b.poly([[0.02, 0.48], [0.5, 0.02], [0.98, 0.48]], COLORS.red);
  b.rect(0.42, 0.68, 0.58, 1, COLORS.brown);
  b.rect(0.2, 0.56, 0.36, 0.72, COLORS.sky);
  b.rect(0.64, 0.56, 0.8, 0.72, COLORS.sky);
}

// The board of a sign. The words are drawn over it by the game.
function sign(b: Brush): void {
  b.rect(0.44, 0.55, 0.56, 1, COLORS.brown);
  b.roundRect(0.02, 0.04, 0.98, 0.62, 0.08, b.c);
}

function drawing(b: Brush, image: DrawOptions['image']): void {
  if (image && image.width > 0 && image.height > 0) {
    const scale = Math.min(b.w / image.width, b.h / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    b.pen.drawImage(image.source as never, (b.w - dw) / 2, (b.h - dh) / 2, dw, dh);
    return;
  }
  // Still loading, or it failed: a box with a pencil mark.
  box(b);
  b.line(0.2, 0.8, 0.8, 0.2, b.dark, 3);
}

// Draws one shape inside the box. color is a colour name or #rrggbb.
export function drawShape(
  pen: Pen,
  shape: Shape,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  opts: DrawOptions = {},
): void {
  const b = new Brush(pen, w, h, toHex(color));
  pen.save();
  if (opts.flip && FACING_SHAPES.includes(shape)) {
    pen.translate(x + w, y);
    pen.scale(-1, 1);
  } else {
    pen.translate(x, y);
  }
  pen.lineJoin = 'round';
  switch (shape) {
    case 'cat': cat(b); break;
    case 'dog': dog(b); break;
    case 'robot': robot(b); break;
    case 'blob': blob(b); break;
    case 'dragon': dragon(b); break;
    case 'bird': bird(b); break;
    case 'fish': fish(b); break;
    case 'star': star(b); break;
    case 'box': box(b); break;
    case 'ball': ball(b); break;
    case 'tree': tree(b); break;
    case 'cloud': cloud(b); break;
    case 'coin': coin(b, opts.time ?? 0); break;
    case 'flag': flag(b); break;
    case 'spike': spike(b); break;
    case 'drawing': drawing(b, opts.image); break;
    case 'ghost': ghost(b); break;
    case 'heart': heart(b); break;
    case 'rocket': rocket(b); break;
    case 'mushroom': mushroom(b); break;
    case 'crown': crown(b); break;
    case 'snowman': snowman(b); break;
    case 'frog': frog(b); break;
    case 'bunny': bunny(b); break;
    case 'bee': bee(b); break;
    case 'flower': flower(b); break;
    case 'apple': apple(b); break;
    case 'sun': sun(b, opts.time ?? 0); break;
    case 'moon': moon(b); break;
    case 'rock': rock(b); break;
    case 'gem': gem(b); break;
    case 'house': house(b); break;
    case 'sign': sign(b); break;
    default: box(b);
  }
  pen.restore();
}
