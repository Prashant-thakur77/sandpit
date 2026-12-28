// @sandpit/pit: the pit service, its builder loop and the golden pit content.
export { createPit, machineBootId } from './server.js';
export type { PitOptions } from './server.js';
export { runBuilder, systemPrompt, builderSummary, noModelDone, TOOLS, TOOL_NAMES, MAX_TOKENS, SUMMARY_MAX } from './builder.js';
export type { BuildEvent, BuildRequest, BuilderDeps, DoneEvent, DoneReason } from './builder.js';
export { createFakeModel } from './fakemodel.js';
export type { FakeModel, FakeScript, FakeTurn } from './fakemodel.js';
export { golden, GoldenError, DEFAULT_KIT_TGZ, GOLDEN_TEMPLATES } from './golden.js';
export type { GoldenOptions, GoldenResult, GoldenTemplate } from './golden.js';
export { readPitSettings, readRole, settingsFile, gameDirOf, SettingsError } from './settings.js';
export { SCRIPTED_WRECKS, scriptedCommands } from './scripted.js';
export type { ScriptedWreck } from './scripted.js';
export type { PitSettings } from './settings.js';
export { sandpitBuild, sandpitPlaytest, readBuild, readPlaytest, TOOL_MISSING } from './sandpit.js';
export type { BuildOutcome } from './sandpit.js';
export { childEnv, run, commitDot, head, GIT_AUTHOR } from './exec.js';
export type { Env, Ran } from './exec.js';
