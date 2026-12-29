// Background scenes and weather, drawn by code behind and in front of the game.
// Nothing here changes the game: it is only looks, so it has no part in the play-test.

import { COLORS, shade, tint } from './colors.js';
import type { Pen } from './shapes.js';
import { GROUND_Y, WORLD_H, WORLD_W } from './types.js';
import type { Scene, Weather } from './types.js';

const TAU = Math.PI * 2;

// A number from 0 to 1 that is always the same for the same n.
export function steady(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function box(pen: Pen, x: number, y: number, w: number, h: number, color: string): void {
  pen.beginPath();
  pen.rect(x, y, w, h);
  pen.fillStyle = color;
  pen.fill();
}

function disc(pen: Pen, x: number, y: number, r: number, color: string): void {
  pen.beginPath();
  pen.arc(x, y, r, 0, TAU);
  pen.fillStyle = color;
  pen.fill();
}

function hill(pen: Pen, x: number, w: number, h: number, color: string): void {
  pen.beginPath();
  pen.moveTo(x, GROUND_Y);
  pen.quadraticCurveTo(x + w / 2, GROUND_Y - h * 2, x + w, GROUND_Y);
  pen.closePath();
  pen.fillStyle = color;
  pen.fill();
}

function triangle(pen: Pen, x: number, w: number, h: number, color: string): void {
  pen.beginPath();
  pen.moveTo(x, GROUND_Y);
  pen.lineTo(x + w / 2, GROUND_Y - h);
  pen.lineTo(x + w, GROUND_Y);
  pen.closePath();
  pen.fillStyle = color;
  pen.fill();
}

// Draws the far background of a scene. slide moves it sideways (a runner's world slides by).
export function drawScene(pen: Pen, scene: Scene, sky: string, slide = 0): void {
  const far = tint(shade(sky, 0.8), 0.15);
  const near = shade(sky, 0.62);
  // Each piece sits at a steady place and wraps round as the world slides.
  const place = (i: number, span: number, speed: number): number => {
    const at = (i * span + steady(i) * span * 0.4 - slide * speed) % (WORLD_W + span);
    return (at < 0 ? at + WORLD_W + span : at) - span;
  };
  pen.save();
  if (scene === 'beach') {
    box(pen, 0, GROUND_Y - 60, WORLD_W, 60, COLORS.teal);
    for (let i = 0; i < 8; i += 1) box(pen, place(i, 120, 0.2), GROUND_Y - 44 + (i % 3) * 12, 50, 3, COLORS.white);
    disc(pen, 110, 80, 34, COLORS.yellow);
  } else if (scene === 'forest') {
    for (let i = 0; i < 5; i += 1) hill(pen, place(i, 220, 0.1), 300, 60 + steady(i + 9) * 40, far);
    for (let i = 0; i < 9; i += 1) {
      const x = place(i, 110, 0.3);
      const h = 90 + steady(i + 3) * 70;
      box(pen, x + 22, GROUND_Y - h * 0.4, 10, h * 0.4, shade(COLORS.brown, 0.8));
      triangle(pen, x, 54, h, near);
    }
  } else if (scene === 'space') {
    for (let i = 0; i < 40; i += 1) disc(pen, steady(i) * WORLD_W, steady(i + 50) * GROUND_Y, 1 + steady(i + 100) * 1.5, COLORS.white);
    disc(pen, 640, 90, 44, COLORS.violet);
    pen.globalAlpha = 0.5;
    disc(pen, 628, 78, 12, COLORS.white);
    pen.globalAlpha = 1;
    disc(pen, 150, 140, 18, COLORS.teal);
  } else if (scene === 'city') {
    for (let i = 0; i < 10; i += 1) {
      const x = place(i, 100, 0.2);
      const h = 80 + steady(i + 5) * 150;
      box(pen, x, GROUND_Y - h, 72, h, i % 2 === 0 ? far : near);
      for (let row = 0; row < Math.floor(h / 30); row += 1) {
        for (let col = 0; col < 3; col += 1) {
          if (steady(i * 31 + row * 7 + col) > 0.35) box(pen, x + 10 + col * 20, GROUND_Y - h + 10 + row * 30, 10, 14, COLORS.yellow);
        }
      }
    }
  } else if (scene === 'snow') {
    for (let i = 0; i < 4; i += 1) {
      const x = place(i, 260, 0.1);
      const h = 150 + steady(i + 2) * 90;
      triangle(pen, x, 300, h, far);
      triangle(pen, x + 105, 90, h * 0.3 + 0, COLORS.white);
    }
    for (let i = 0; i < 6; i += 1) hill(pen, place(i, 180, 0.3), 240, 22, COLORS.white);
  }
  pen.restore();
}

// Draws rain, snow or night stars over the game. time is seconds.
export function drawWeather(pen: Pen, weather: Weather, time: number): void {
  pen.save();
  if (weather === 'rain') {
    pen.strokeStyle = COLORS.sky;
    pen.lineWidth = 2;
    pen.globalAlpha = 0.7;
    for (let i = 0; i < 70; i += 1) {
      const speed = 500 + steady(i) * 200;
      const x = (steady(i + 200) * (WORLD_W + 80) - time * 60) % (WORLD_W + 80);
      const y = (steady(i + 400) * WORLD_H + time * speed) % WORLD_H;
      pen.beginPath();
      pen.moveTo(x < 0 ? x + WORLD_W + 80 : x, y);
      pen.lineTo((x < 0 ? x + WORLD_W + 80 : x) - 4, y + 14);
      pen.stroke();
    }
  } else if (weather === 'snow') {
    pen.globalAlpha = 0.9;
    for (let i = 0; i < 60; i += 1) {
      const speed = 40 + steady(i) * 50;
      const x = steady(i + 200) * WORLD_W + Math.sin(time * 1.5 + i) * 14;
      const y = (steady(i + 400) * WORLD_H + time * speed) % WORLD_H;
      disc(pen, x, y, 2 + steady(i + 600) * 2, COLORS.white);
    }
  } else {
    for (let i = 0; i < 50; i += 1) {
      pen.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(time * (0.6 + steady(i)) + i));
      disc(pen, steady(i + 20) * WORLD_W, steady(i + 70) * (GROUND_Y - 40), 1 + steady(i + 90) * 1.6, COLORS.white);
    }
  }
  pen.globalAlpha = 1;
  pen.restore();
}
