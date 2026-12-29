// The browser runtime: draws the simulation on a canvas, reads keys and touch,
// and talks to the page around it with postMessage. It asks for no network.

import { shade, toHex } from './colors.js';
import { drawScene, drawWeather } from './scenery.js';
import { FACING_SHAPES, drawShape } from './shapes.js';
import type { DrawOptions, Pen } from './shapes.js';
import { createSim } from './sim.js';
import type { Sim } from './sim.js';
import { audioPlan, musicNotes, soundNotes } from './sound.js';
import type { Note } from './sound.js';
import { GROUND_Y, STEP, WORLD_H, WORLD_W } from './types.js';
import type { Game, Input, KeyEvent, KeyName, RulesModule, SoundName } from './types.js';

export interface RuntimeConfig {
  // A validated game with its defaults filled.
  game: Game;
  rules?: RulesModule | null;
  seed?: number;
  // Packages that rules.js may reach through api.use.
  packages?: Record<string, unknown>;
  // Data URLs by file name. When left out they are read from the page's source block.
  drawings?: Record<string, string>;
  sounds?: Record<string, string>;
  canvas?: HTMLCanvasElement | null;
}

export interface RuntimeHandle {
  restart(): void;
  stop(): void;
  readonly sim: Sim | null;
}

type Phase = 'loading' | 'playing' | 'won' | 'lost' | 'error';

// The random numbers rules.js sees through Math.random come from the running sim.
let activeRandom: () => number = () => 0;

// A copy of Math for rules.js whose random is the seeded one.
export const rulesMath: Math = (() => {
  const copy: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(Math)) copy[key] = (Math as unknown as Record<string, unknown>)[key];
  copy['random'] = () => activeRandom();
  return copy as unknown as Math;
})();

const KEY_CODES: Record<string, KeyName> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'jump',
  ArrowUp: 'jump',
  KeyW: 'jump',
};

const BUTTON = 72;
const KEYS: KeyName[] = ['left', 'right', 'jump'];

function readPageAssets(): { drawings: Record<string, string>; sounds: Record<string, string> } {
  const out = { drawings: {} as Record<string, string>, sounds: {} as Record<string, string> };
  try {
    const block = document.getElementById('sandpit-source');
    if (!block || !block.textContent) return out;
    const source = JSON.parse(block.textContent) as { drawings?: Record<string, string>; sounds?: Record<string, string> };
    for (const [name, data] of Object.entries(source.drawings ?? {})) out.drawings[name] = `data:image/png;base64,${data}`;
    for (const [name, data] of Object.entries(source.sounds ?? {})) out.sounds[name] = `data:audio/wav;base64,${data}`;
  } catch {
    // A page with no source block still plays, with boxes for drawings and no sound.
  }
  return out;
}

function fileName(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? path : path.slice(at + 1);
}

function dataUrlBytes(url: string): ArrayBuffer {
  const raw = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

export function start(config: RuntimeConfig): RuntimeHandle {
  const game = config.game;
  const seed = config.seed ?? 1;
  const canvas = config.canvas ?? (document.getElementById('game') as HTMLCanvasElement | null);
  const ctx = canvas ? canvas.getContext('2d') : null;
  const sky = toHex(game.world.sky);
  const ground = toHex(game.world.ground);
  const inkOnSky = luminance(sky) > 0.55 ? '#1a1a1a' : '#ffffff';

  let sim: Sim | null = null;
  let phase: Phase = 'loading';
  let stopped = false;
  let stepIndex = 0;
  let loadMs = 0;
  let lastFrame = 0;
  let acc = 0;
  let frame = 0;
  let clock = 0;
  let parentPaused = false;
  let remote = false;
  let touchMode = false;
  let posted = '';
  let keyTimer = 0;
  let outgoing: KeyEvent[] = [];
  let replay: { events: { step: number; key: KeyName; down: boolean }[]; next: number; last: number } | null = null;

  // Each key is held while any source holds it: a keyboard key, a finger, or the page around the game.
  const holders: Record<KeyName, Set<string>> = { left: new Set(), right: new Set(), jump: new Set() };
  const held: Input = { left: false, right: false, jump: false };
  const replayHeld: Input = { left: false, right: false, jump: false };
  const touches = new Map<number, KeyName | null>();
  const facing = new Map<string, { x: number; flip: boolean }>();

  // Drawings and sounds.
  const page = config.drawings && config.sounds ? { drawings: {}, sounds: {} } : readPageAssets();
  const drawingUrls = config.drawings ?? page.drawings;
  const soundUrls = config.sounds ?? page.sounds;
  const images = new Map<string, { source: HTMLImageElement; ready: boolean }>();
  const imageFor = (path: string | undefined): DrawOptions['image'] => {
    if (!path) return null;
    let entry = images.get(path);
    if (!entry) {
      const url = drawingUrls[fileName(path)];
      if (!url || typeof Image === 'undefined') return null;
      const created = { source: new Image(), ready: false };
      created.source.onload = () => {
        created.ready = true;
      };
      created.source.setAttribute('src', url);
      images.set(path, created);
      entry = created;
    }
    if (!entry.ready) return null;
    return { source: entry.source, width: entry.source.naturalWidth, height: entry.source.naturalHeight };
  };

  // Sound stays off until the player presses a key or taps. One setting turns it all off.
  const plan = audioPlan(game);
  let musicOn = plan.music;
  let musicNext = 0;
  const loop = musicNotes(plan.tune);
  let audio: AudioContext | null = null;
  const buffers = new Map<SoundName, AudioBuffer>();
  const unlockAudio = (): void => {
    if (audio || !plan.on) return;
    const Ctor =
      (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const made = new Ctor();
      audio = made;
      for (const [name, path] of Object.entries(game.sounds ?? {}) as [SoundName, string][]) {
        const url = soundUrls[fileName(path)];
        if (!url) continue;
        made
          .decodeAudioData(dataUrlBytes(url))
          .then((buffer) => {
            buffers.set(name, buffer);
          })
          .catch(() => undefined);
      }
    } catch {
      audio = null;
    }
  };
  const playNotes = (notes: Note[], from: number): void => {
    if (!audio) return;
    for (const note of notes) {
      const at = from + note.at;
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.type = note.wave;
      tone.frequency.setValueAtTime(note.from, at);
      if (note.to !== note.from) tone.frequency.linearRampToValueAtTime(note.to, at + note.len);
      level.gain.setValueAtTime(note.gain, at);
      level.gain.linearRampToValueAtTime(0, at + note.len);
      tone.connect(level);
      level.connect(audio.destination);
      tone.start(at);
      tone.stop(at + note.len + 0.02);
    }
  };
  const playSound = (name: SoundName): void => {
    if (!audio || !plan.on) return;
    try {
      const buffer = buffers.get(name);
      if (buffer) {
        const node = audio.createBufferSource();
        node.buffer = buffer;
        node.connect(audio.destination);
        node.start();
        return;
      }
      playNotes(soundNotes(name, plan.pitch[name]), audio.currentTime);
    } catch {
      // Sound is a nicety. The game goes on without it.
    }
  };
  // The music loop is laid down one turn at a time, a little ahead of the clock.
  const playMusic = (): void => {
    if (!audio || !plan.on || !musicOn) return;
    try {
      const now = audio.currentTime;
      if (musicNext < now) musicNext = now + 0.05;
      if (musicNext - now > 0.3) return;
      playNotes(loop.notes, musicNext);
      musicNext += loop.seconds;
    } catch {
      // Music is a nicety too.
    }
  };

  // Messages to the page around the game. The payload holds nothing private.
  const post = (message: unknown): void => {
    try {
      window.parent.postMessage(message, '*');
    } catch {
      // No page around the game.
    }
  };
  const postState = (force = false): void => {
    const s = sim?.state;
    const message: Record<string, unknown> = {
      type: 'sandpit:state',
      score: s ? s.score : 0,
      lives: s ? s.lives : game.hero.lives,
      won: s ? s.won : false,
      lost: s ? s.lost : false,
    };
    if (phase === 'error') message['error'] = true;
    const text = JSON.stringify(message);
    if (!force && text === posted) return;
    posted = text;
    post(message);
  };
  const flushKeys = (): void => {
    keyTimer = 0;
    if (outgoing.length === 0) return;
    post({ type: 'sandpit:keys', keys: outgoing });
    outgoing = [];
  };

  const fail = (): void => {
    phase = 'error';
    postState();
  };

  const newSim = (): void => {
    stepIndex = 0;
    acc = 0;
    outgoing = [];
    keyTimer = 0;
    facing.clear();
    try {
      sim = createSim(game, config.rules ?? null, seed, config.packages ?? {});
      const made = sim;
      activeRandom = () => made.random();
      phase = phase === 'loading' ? 'loading' : 'playing';
      postState(true);
    } catch {
      sim = null;
      fail();
    }
  };

  const restart = (): void => {
    replay = null;
    if (phase !== 'loading') phase = 'playing';
    newSim();
    // Keys still held count from step 0 of the new game.
    for (const key of KEYS) {
      if (held[key]) outgoing.push({ t: 0, key, down: true });
    }
  };

  const setHeld = (key: KeyName, source: string, down: boolean): void => {
    if (down) holders[key].add(source);
    else holders[key].delete(source);
    const now = holders[key].size > 0;
    if (now === held[key]) return;
    held[key] = now;
    if (!replay && (phase === 'playing' || phase === 'loading')) {
      outgoing.push({ t: Math.round((stepIndex * 1000) / 60), key, down: now });
    }
  };

  const releaseLocal = (): void => {
    for (const key of KEYS) {
      for (const source of [...holders[key]]) {
        if (source !== 'remote') setHeld(key, source, false);
      }
    }
    touches.clear();
  };

  const finished = (): boolean => phase === 'won' || phase === 'lost';

  const stepOnce = (): void => {
    if (!sim) return;
    let input: Input = held;
    if (replay) {
      while (replay.next < replay.events.length && (replay.events[replay.next]?.step ?? Infinity) <= stepIndex) {
        const ev = replay.events[replay.next];
        if (ev) replayHeld[ev.key] = ev.down;
        replay.next += 1;
      }
      input = replayHeld;
    }
    try {
      sim.step(input, STEP);
    } catch {
      fail();
      return;
    }
    stepIndex += 1;
    for (const event of sim.events) playSound(event);
    if (sim.state.won) phase = 'won';
    else if (sim.state.lost) phase = 'lost';
    postState();
    if (finished()) flushKeys();
    if (replay && (finished() || stepIndex > replay.last)) replay = null;
  };

  // Layout: the 800 by 450 world scaled to fit, with bars in the sky colour.
  let viewW = 800;
  let viewH = 450;
  let dpr = 1;
  const resize = (): void => {
    if (!canvas) return;
    viewW = Math.max(1, window.innerWidth || 800);
    viewH = Math.max(1, window.innerHeight || 450);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  };
  const layout = (): { scale: number; ox: number; oy: number } => {
    const scale = Math.min(viewW / WORLD_W, viewH / WORLD_H);
    return { scale, ox: (viewW - WORLD_W * scale) / 2, oy: (viewH - WORLD_H * scale) / 2 };
  };

  const buttons = (): { key: KeyName; label: string; x: number; y: number }[] => {
    const r = BUTTON / 2;
    const y = viewH - 16 - r;
    return [
      { key: 'left', label: 'Left', x: 16 + r, y },
      { key: 'right', label: 'Right', x: 16 + BUTTON + 12 + r, y },
      { key: 'jump', label: 'Jump', x: viewW - 16 - r, y },
    ];
  };
  const buttonAt = (x: number, y: number): KeyName | null => {
    for (const b of buttons()) {
      if (Math.hypot(x - b.x, y - b.y) <= BUTTON / 2 + 10) return b.key;
    }
    return null;
  };

  const text = (c: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center'): void => {
    c.font = `bold ${size}px sans-serif`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.lineWidth = Math.max(2, size / 8);
    c.lineJoin = 'round';
    c.strokeStyle = color === '#ffffff' ? '#1a1a1a' : '#ffffff';
    c.strokeText(value, x, y);
    c.fillStyle = color;
    c.fillText(value, x, y);
  };

  const isPaused = (): boolean => {
    if (parentPaused) return true;
    if (replay || remote || touchMode) return false;
    return typeof document.hasFocus === 'function' ? !document.hasFocus() : false;
  };

  const draw = (): void => {
    if (!ctx) return;
    const c = ctx;
    const pen = c as unknown as Pen;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = sky;
    c.fillRect(0, 0, viewW, viewH);
    const { scale, ox, oy } = layout();
    c.save();
    c.translate(ox, oy);
    c.scale(scale, scale);
    c.beginPath();
    c.rect(0, 0, WORLD_W, WORLD_H);
    c.clip();

    if (game.world.scene) {
      const slide = game.mode === 'runner' && sim ? sim.state.time * (game.world.pace ?? 200) : 0;
      drawScene(pen, game.world.scene, sky, slide);
    }
    c.fillStyle = ground;
    c.fillRect(0, GROUND_Y, WORLD_W, WORLD_H - GROUND_Y);
    c.fillStyle = shade(ground, 0.7);
    c.fillRect(0, GROUND_Y, WORLD_W, 3);

    const s = sim?.state;
    if (s && phase !== 'loading') {
      for (const thing of s.things) {
        if (thing.kind === 'pit') {
          // A hole in the ground.
          c.fillStyle = shade(sky, 0.35);
          c.fillRect(thing.x, GROUND_Y, thing.w, WORLD_H - GROUND_Y);
          continue;
        }
        // A thing faces the way it last moved.
        let seen = facing.get(thing.id);
        if (!seen) {
          seen = { x: thing.x, flip: false };
          facing.set(thing.id, seen);
        }
        if (thing.x < seen.x - 0.001) seen.flip = true;
        else if (thing.x > seen.x + 0.001) seen.flip = false;
        seen.x = thing.x;
        const flip = seen.flip && FACING_SHAPES.includes(thing.shape);
        drawShape(pen, thing.shape, thing.x, thing.y, thing.w, thing.h, thing.color, {
          time: clock,
          flip,
          image: thing.shape === 'drawing' ? imageFor(thing.drawing) : null,
        });
        if (thing.text && thing.shape === 'sign') {
          const size = Math.max(10, Math.min(18, thing.h * 0.26));
          c.font = `bold ${size}px sans-serif`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillStyle = luminance(toHex(thing.color)) > 0.55 ? '#1a1a1a' : '#ffffff';
          c.fillText(thing.text, thing.x + thing.w / 2, thing.y + thing.h * 0.33, thing.w * 0.9);
        }
      }
      const hero = s.hero;
      const size = game.hero.size;
      // The hero blinks for a second after losing a life.
      if (!(hero.hurtTimer > 0 && frame % 2 === 1)) {
        drawShape(pen, game.hero.shape, hero.x, hero.y, size, size, game.hero.color, {
          time: clock,
          flip: hero.facing === -1,
          image: game.hero.shape === 'drawing' ? imageFor(game.hero.drawing) : null,
        });
      }
      if (sim && s.said && sim.saidAt >= 0 && s.time - sim.saidAt < 2) {
        c.font = 'bold 16px sans-serif';
        const width = Math.min(360, c.measureText(s.said).width + 20);
        const bx = Math.max(4, Math.min(WORLD_W - width - 4, hero.x + size / 2 - width / 2));
        const by = Math.max(34, hero.y - 40);
        c.fillStyle = '#ffffff';
        c.strokeStyle = '#1a1a1a';
        c.lineWidth = 2;
        c.beginPath();
        c.rect(bx, by, width, 30);
        c.fill();
        c.stroke();
        c.fillStyle = '#1a1a1a';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(s.said, bx + width / 2, by + 15, width - 12);
      }
      if (game.world.weather) drawWeather(pen, game.world.weather, clock);
      text(c, `Lives ${Math.max(0, s.lives)}`, 12, 18, 20, inkOnSky, 'left');
      const goal = game.rules.win === 'score' ? ` of ${game.rules.goal ?? 10}` : '';
      text(c, `Score ${s.score}${goal}`, WORLD_W / 2, 18, 20, inkOnSky);
      const limit = game.rules.win === 'survive' ? (game.rules.seconds ?? 30) : game.rules.timer;
      if (limit !== undefined) {
        const left = Math.max(0, Math.ceil(limit - s.time - 1e-6));
        text(c, `Time ${left}`, WORLD_W - 12, 18, 20, inkOnSky, 'right');
      }
    }

    const dim = (): void => {
      c.fillStyle = 'rgba(0, 0, 0, 0.45)';
      c.fillRect(0, 0, WORLD_W, WORLD_H);
    };
    if (phase === 'loading') {
      text(c, game.text.title, WORLD_W / 2, WORLD_H / 2 - 20, 44, inkOnSky);
    } else if (phase === 'error') {
      dim();
      text(c, 'The game has stopped.', WORLD_W / 2, WORLD_H / 2, 32, '#ffffff');
    } else if (phase === 'won' || phase === 'lost') {
      dim();
      text(c, phase === 'won' ? game.text.win : game.text.lose, WORLD_W / 2, WORLD_H / 2 - 24, 48, '#ffffff');
      text(c, 'Tap to play again', WORLD_W / 2, WORLD_H / 2 + 36, 24, '#ffffff');
    } else if (isPaused() && !parentPaused) {
      dim();
      text(c, 'Click the game to play', WORLD_W / 2, WORLD_H / 2, 30, '#ffffff');
    } else if (parentPaused) {
      dim();
    }
    c.restore();

    if (touchMode && phase === 'playing') {
      for (const b of buttons()) {
        c.beginPath();
        c.arc(b.x, b.y, BUTTON / 2, 0, Math.PI * 2);
        c.fillStyle = held[b.key] ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.5)';
        c.fill();
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(26, 26, 26, 0.7)';
        c.stroke();
        c.font = 'bold 16px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#1a1a1a';
        c.fillText(b.label, b.x, b.y);
      }
    }
  };

  const onFrame = (now: number): void => {
    if (stopped) return;
    window.requestAnimationFrame(onFrame);
    const elapsed = lastFrame === 0 ? 0 : Math.min(250, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (document.hidden) return;
    frame += 1;
    clock += elapsed / 1000;
    if (phase === 'loading') {
      loadMs += elapsed;
      if (loadMs >= 500) phase = 'playing';
    } else if (phase === 'playing' && !isPaused()) {
      acc += elapsed / 1000;
      let ran = 0;
      while (acc >= STEP && ran < 5 && phase === 'playing') {
        stepOnce();
        acc -= STEP;
        ran += 1;
      }
      if (acc >= STEP) acc = 0;
    }
    if (phase === 'playing' && !isPaused()) playMusic();
    keyTimer += elapsed;
    if (keyTimer >= 1000) flushKeys();
    draw();
  };

  // Keyboard.
  const onKeyDown = (event: KeyboardEvent): void => {
    unlockAudio();
    const key = KEY_CODES[event.code];
    const again = event.code === 'KeyR' || event.code === 'Enter';
    if (key) {
      event.preventDefault();
      if (!replay && !event.repeat) setHeld(key, `key:${event.code}`, true);
    } else if (again) {
      event.preventDefault();
      if (finished()) restart();
    } else if (event.code === 'KeyM' && !event.repeat) {
      // M turns the music on and off while playing.
      musicOn = !musicOn;
    }
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    const key = KEY_CODES[event.code];
    if (!key) return;
    event.preventDefault();
    setHeld(key, `key:${event.code}`, false);
  };

  // Touch: each finger holds its own button.
  const touchPoint = (touch: Touch): { x: number; y: number } => {
    const box = canvas && typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: touch.clientX - box.left, y: touch.clientY - box.top };
  };
  const onTouchStart = (event: TouchEvent): void => {
    event.preventDefault();
    touchMode = true;
    unlockAudio();
    if (finished()) {
      restart();
      return;
    }
    if (replay) return;
    for (const touch of Array.from(event.changedTouches)) {
      const p = touchPoint(touch);
      const key = buttonAt(p.x, p.y);
      touches.set(touch.identifier, key);
      if (key) setHeld(key, `touch:${touch.identifier}`, true);
    }
  };
  const onTouchMove = (event: TouchEvent): void => {
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      if (!touches.has(touch.identifier)) continue;
      const before = touches.get(touch.identifier) ?? null;
      const p = touchPoint(touch);
      const key = buttonAt(p.x, p.y);
      if (key === before) continue;
      if (before) setHeld(before, `touch:${touch.identifier}`, false);
      touches.set(touch.identifier, key);
      if (key && !replay) setHeld(key, `touch:${touch.identifier}`, true);
    }
  };
  const onTouchEnd = (event: TouchEvent): void => {
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      const before = touches.get(touch.identifier) ?? null;
      if (before) setHeld(before, `touch:${touch.identifier}`, false);
      touches.delete(touch.identifier);
    }
  };
  const onMouseDown = (): void => {
    unlockAudio();
    try {
      window.focus();
    } catch {
      // Focus is a nicety.
    }
    if (finished()) restart();
  };

  // Messages from the page around the game.
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent) return;
    const data = event.data as { type?: unknown; [key: string]: unknown } | null;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
    if (data.type === 'sandpit:reset' || data.type === 'sandpit:restart') {
      restart();
    } else if (data.type === 'sandpit:music') {
      musicOn = typeof data['on'] === 'boolean' ? data['on'] : !musicOn;
    } else if (data.type === 'sandpit:pause') {
      parentPaused = typeof data['paused'] === 'boolean' ? data['paused'] : !parentPaused;
    } else if (data.type === 'sandpit:input') {
      const key = (data['key'] ?? data['k']) as KeyName;
      const down = data['down'] ?? data['d'];
      if (!KEYS.includes(key)) return;
      remote = true;
      if (!replay) setHeld(key, 'remote', down === true || down === 1);
    } else if (data.type === 'sandpit:replay') {
      const list = Array.isArray(data['keys']) ? (data['keys'] as unknown[]) : [];
      const events: { step: number; key: KeyName; down: boolean }[] = [];
      for (const item of list.slice(0, 2000)) {
        const ev = item as Partial<KeyEvent> | null;
        if (!ev || typeof ev.t !== 'number' || !KEYS.includes(ev.key as KeyName) || typeof ev.down !== 'boolean') continue;
        events.push({ step: Math.max(0, Math.round((ev.t * 60) / 1000)), key: ev.key as KeyName, down: ev.down });
      }
      events.sort((a, b) => a.step - b.step);
      restart();
      if (phase === 'loading') phase = 'playing';
      replayHeld.left = false;
      replayHeld.right = false;
      replayHeld.jump = false;
      outgoing = [];
      const last = events.length > 0 ? (events[events.length - 1]?.step ?? 0) : 0;
      replay = { events, next: 0, last: Math.min(3600, last + 60) };
    }
  };

  const onBlur = (): void => {
    releaseLocal();
  };

  const listen = (target: { addEventListener?: unknown } | null | undefined, type: string, handler: unknown, options?: unknown): void => {
    if (target && typeof target.addEventListener === 'function') {
      (target.addEventListener as (t: string, h: unknown, o?: unknown) => void).call(target, type, handler, options);
    }
  };
  const unlisten = (target: { removeEventListener?: unknown } | null | undefined, type: string, handler: unknown): void => {
    if (target && typeof target.removeEventListener === 'function') {
      (target.removeEventListener as (t: string, h: unknown) => void).call(target, type, handler);
    }
  };

  try {
    touchMode = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    touchMode = false;
  }
  resize();
  newSim();
  listen(window, 'resize', resize);
  listen(window, 'keydown', onKeyDown);
  listen(window, 'keyup', onKeyUp);
  listen(window, 'blur', onBlur);
  listen(window, 'message', onMessage);
  listen(canvas, 'touchstart', onTouchStart, { passive: false });
  listen(canvas, 'touchmove', onTouchMove, { passive: false });
  listen(canvas, 'touchend', onTouchEnd, { passive: false });
  listen(canvas, 'touchcancel', onTouchEnd, { passive: false });
  listen(canvas, 'mousedown', onMouseDown);
  draw();
  window.requestAnimationFrame(onFrame);

  return {
    restart,
    stop(): void {
      stopped = true;
      unlisten(window, 'resize', resize);
      unlisten(window, 'keydown', onKeyDown);
      unlisten(window, 'keyup', onKeyUp);
      unlisten(window, 'blur', onBlur);
      unlisten(window, 'message', onMessage);
      unlisten(canvas, 'touchstart', onTouchStart);
      unlisten(canvas, 'touchmove', onTouchMove);
      unlisten(canvas, 'touchend', onTouchEnd);
      unlisten(canvas, 'touchcancel', onTouchEnd);
      unlisten(canvas, 'mousedown', onMouseDown);
    },
    get sim(): Sim | null {
      return sim;
    },
  };
}

function luminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
