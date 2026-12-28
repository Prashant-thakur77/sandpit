// The lines the Line sent to each scope that may be read aloud, held in memory alone.
import { maySpeak, rateOk, rememberSpoken } from '@sandpit/core';
import type { SpokenLine } from '@sandpit/core';
import type { World } from './world.js';

const rings = new WeakMap<World, Map<string, SpokenLine[]>>();
const rates = new WeakMap<World, Map<string, number[]>>();

function ringsOf(world: World): Map<string, SpokenLine[]> {
  let map = rings.get(world);
  if (!map) rings.set(world, (map = new Map()));
  return map;
}

/** Notes a line the server sent to a scope, so `POST /api/speak` will read it and nothing else. */
export function speakable(world: World, scope: string, text: string): void {
  const map = ringsOf(world);
  map.set(scope, rememberSpoken(map.get(scope) ?? [], text, Date.parse(world.now())));
}

export function wasSent(world: World, scope: string, text: string): boolean {
  return maySpeak(ringsOf(world).get(scope) ?? [], text, Date.parse(world.now()));
}

/** A rolling limit per key (a scope and a kind of request). False when this request is one too many. */
export function underRate(world: World, key: string, max: number): boolean {
  let map = rates.get(world);
  if (!map) rates.set(world, (map = new Map()));
  const next = rateOk(map.get(key) ?? [], Date.parse(world.now()), max);
  map.set(key, next.times);
  return next.ok;
}
