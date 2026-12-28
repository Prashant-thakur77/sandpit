// How this Line controls other Sprites, for the grown-up page: the laptop stand-in, the HTTP API
// with a token, or capability grants. Under grants the driver's self-test is run and its report kept.
import { controlView } from '@sandpit/core';
import type { ControlView } from '@sandpit/core';
import type { ControlReport, GrantsDriver } from '@sandpit/drivers';
import type { World } from './world.js';

const KEY = 'control.report';

/** Runs the driver's self-test of its read-only command forms, when it has one, and keeps the report. */
export async function probeControl(world: World): Promise<ControlReport | null> {
  const driver = world.driver as Partial<GrantsDriver>;
  if (typeof driver.probeControl !== 'function') return null;
  const report = await driver.probeControl(world.pitName());
  world.db.kvSet(KEY, JSON.stringify(report));
  return report;
}

/** What the grown-up page shows about control. The words are decided in core. */
export function controlState(world: World): ControlView {
  const driver = world.driver as Partial<GrantsDriver>;
  const mode = world.driver.kind === 'local' ? 'local' : world.driver.supportsExec ? 'direct' : 'grants';
  const live = typeof driver.controlReport === 'function' ? driver.controlReport() : null;
  return controlView(mode, live ?? world.db.kvJson<ControlReport>(KEY));
}
