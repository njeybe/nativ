import fs from 'node:fs';
import path from 'node:path';
import { resolveAssetDir } from '../modules/state/index.js';
import pc from 'picocolors';
import {
  detectProject, buildContextContent, bootstrapState, resolveState, LEGACY_DIRS, adoptNotes,
  resolveStateHome, isPlaceholderCheck, checkTools, NO_REAL_CHECK, SET_CHECK_HINT,
} from '../modules/state/index.js';
import type { BootstrapResult, ProjectInfo } from '../modules/state/index.js';
import {
  applySetup, resolveSetupClis, stampManaged, ensureSubagentsDir, installTasteBundle, readStateTemplate,
  seedContext, seedSubagentGuides, seedUiSpecs, defaultHasBinary,
} from '../modules/setup/index.js';
import type { SetupResult } from '../modules/setup/index.js';
import { writeSettings } from '../modules/settings/index.js';
import { planStore } from '../modules/plan/index.js';
import {
  DESIGN_PROFILES, scanStyle, isCodebase, listStyleSources, seedContract,
} from '../modules/contracts/index.js';
import type { CodeStyleFile } from '../modules/guards/index.js';

type Say = (line: string) => void;

export interface InitOptions {
  force?: boolean;
  design?: string;
  gitVisibility?: 'hidden' | 'shared';
  cli?: string[];
  /** Also write the Claude project files the plugin now delivers. */
  projectFiles?: boolean;
  /** Core parts only: empty plan, no contracts or guides, `parts: []`. */
  lite?: boolean;
  /** Keep state in the project (.ai/) instead of the external state folder. */
  legacyState?: boolean;
  newId?: boolean;
  adopt?: boolean;
  /** The typed project id that --adopt needs. */
  confirm?: string;
  detectBinary?: (binary: string) => boolean;
}

export interface InitRun {
  /** Lines for stderr, printed before `lines`. */
  errors: string[];
  lines: string[];
  failed: boolean;
}

const ICON: Record<string, string> = { created: '+', updated: '~', unchanged: '=', skipped: '!' };

/** The lines that describe what setup changed. */
export function setupResultLines(result: SetupResult): string[] {
  const paint = (action: string, text: string) =>
    action === 'created' ? pc.green(text)
      : action === 'updated' ? pc.cyan(text)
      : action === 'skipped' ? pc.yellow(text)
      : pc.dim(text);
  const lines: string[] = [];
  for (const change of result.changes) {
    const created = change.action === 'created' || change.action === 'updated';
    const verb = result.dryRun && created ? `would be ${change.action}` : change.action;
    const detail = change.detail ? `: ${change.detail}` : '';
    lines.push(paint(change.action, `  ${ICON[change.action]} ${change.path}`) + pc.dim(`  ${verb}${detail}`));
  }
  for (const warning of result.warnings) lines.push(pc.yellow(`\n⚠ ${warning}`));
  return lines;
}

export function mixedTraits(style: CodeStyleFile): string[] {
  const out: string[] = [];
  for (const [lang, map] of Object.entries(style.project)) {
    for (const [trait, e] of Object.entries(map ?? {})) {
      if (e.value === 'mixed') out.push(`${lang}.${trait}`);
    }
  }
  return out;
}

function getTemplatesDir(): string {
  return resolveAssetDir(import.meta.url, 'templates');
}

// Values are escaped for a JSON string and passed through a function,
// so a quote, a backslash, $& or $' in a value stays exactly as written.
export function fillJsonTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (placeholder, name: string) => {
    if (!Object.hasOwn(values, name)) return placeholder;
    return JSON.stringify(values[name]).slice(1, -1);
  });
}

/** Detection notes, a missing real check, and check tools not installed on this computer. */
export function checkReportLines(info: ProjectInfo, hasBinary: (name: string) => boolean): string[] {
  const lines: string[] = [];
  if (info.verificationNote) lines.push(pc.yellow(`! Detection note: ${info.verificationNote}`));
  if (isPlaceholderCheck(info.verificationCommand)) {
    lines.push(pc.yellow(`! ${NO_REAL_CHECK}. ${SET_CHECK_HINT}`));
  }
  for (const tool of checkTools(info.verificationCommand)) {
    if (!hasBinary(tool)) lines.push(pc.yellow(`! The check needs ${tool}, which is not installed on this computer.`));
  }
  return lines;
}

// Scans an existing git codebase; returns the rules still pending. Never throws.
function scanCodeStyle(say: Say, targetDir: string): string[] {
  try {
    const sources = listStyleSources(targetDir);
    if (!sources.available) {
      say(pc.dim(`- Code style scan skipped: ${sources.reason}`));
      return [];
    }
    if (!isCodebase(sources.files)) return [];
    const result = scanStyle(targetDir);
    const style = result.style;
    if (!style) {
      say(pc.dim(`- Code style scan skipped: ${result.reason}`));
      return [];
    }
    const tools = [...new Set(style.formatters.map((f) => f.tool))];
    const parts = [...style.languages, ...tools, `${mixedTraits(style).length} mixed traits`];
    say(pc.green(`✔ Code style: ${parts.join(', ')}`));
    return style.decisions.filter((d) => d.status === 'pending').map((d) => d.rule);
  } catch (err) {
    say(pc.yellow(`! Code style scan failed: ${(err as Error).message}`));
    return [];
  }
}

// Names only: a stray settings file may hold credentials, so no contents are shown.
function reportStraySettings(say: Say, boot: BootstrapResult, settingsDir: string): void {
  const stray = `${LEGACY_DIRS.settings}/`;
  if (boot.moved?.length) {
    say(pc.green(`✔ Moved from ${stray} to ${settingsDir}: ${boot.moved.join(', ')}`));
  }
  if (boot.kept?.length) {
    const names = boot.kept.join(', ');
    const reason = `already in ${settingsDir}, or the move failed`;
    say(pc.yellow(`! Still in ${stray}: ${names} (${reason}). Move or merge them by hand.`));
  }
}

function reportNotes(say: Say, moved: string[], kept: string[], where: string): void {
  if (moved.length) say(pc.green(`✔ Moved your earlier notes into ${where}: ${moved.join(', ')}`));
  if (kept.length) {
    const reason = `already in ${where}, or the move failed`;
    say(pc.yellow(`! Still in the notes folder: ${kept.join(', ')} (${reason}). Merge them by hand.`));
  }
}

interface LiteSeed {
  templatesDir: string;
  targetDir: string;
  values: Record<string, string>;
  force?: boolean;
}

// Lite: an empty plan and `parts: []`; contracts and guides come later with `nativ parts on`.
function seedLite(say: Say, seed: LiteSeed): void {
  const template = readStateTemplate(seed.templatesDir, seed.targetDir, 'plan');
  const plan = { ...JSON.parse(fillJsonTemplate(template, seed.values)), milestones: [] };
  const content = JSON.stringify(plan, null, 2) + '\n';
  if (planStore.seedPlan(seed.targetDir, content, { overwrite: seed.force })) {
    say(pc.green('✔ Created an empty master plan'));
  }
  writeSettings(seed.targetDir, { parts: [] });
  say(pc.green('✔ Lite mode: core only (parts: none). Add more with: nativ parts on <part>'));
}

/** Scaffolds the .ai/ workflow; returns the report lines and prints nothing. */
export function initProject(targetDirArg?: string, options: InitOptions = {}): InitRun {
  const lines: string[] = [];
  const say: Say = (line) => lines.push(line);
  if (options.design !== undefined && !(DESIGN_PROFILES as readonly string[]).includes(options.design)) {
    const list = DESIGN_PROFILES.join(', ');
    const message = pc.red(`✖ Unknown design profile "${options.design}". Use one of: ${list}`);
    return { errors: [message], lines, failed: true };
  }
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const templatesDir = getTemplatesDir();

  say(pc.bold(pc.cyan('\nNativ: Initializing Multi-Tier Pipeline...')));
  say(pc.dim(`Target directory: ${targetDir}`));

  // 1. Run scanner
  say(pc.yellow('Scanning repository structure & tech stack...'));
  const projectInfo = detectProject(targetDir);

  say(pc.green(`✔ Identified: ${pc.bold(projectInfo.projectName)} (${pc.cyan(projectInfo.repositoryType)})`));
  say(pc.dim('  ├─ Workspace Topology: ') + pc.white(projectInfo.repositoryType));
  if (projectInfo.monorepoWorkspaces.length > 0) {
    say(pc.dim('  │  └─ Workspaces: ') + pc.white(projectInfo.monorepoWorkspaces.join(', ')));
  }
  say(pc.dim('  ├─ Runtime & Language: ') + pc.white(projectInfo.runtime));
  say(pc.dim('  ├─ Framework: ') + pc.white(projectInfo.framework));
  const ormDisplay = projectInfo.detectedOrmConfig
    ? `${projectInfo.databaseOrm} (${projectInfo.detectedOrmConfig})`
    : projectInfo.databaseOrm;
  say(pc.dim('  ├─ Database & ORM: ') + pc.white(ormDisplay));
  if (projectInfo.ecosystemManifests.length > 0) {
    say(pc.dim('  ├─ Manifests Scanned: ') + pc.dim(projectInfo.ecosystemManifests.join(', ')));
  }
  say(pc.dim('  └─ Verification Gate: ') + pc.cyan(projectInfo.verificationCommand));
  for (const line of checkReportLines(projectInfo, options.detectBinary ?? defaultHasBinary)) say(line);
  say('');

  // 2. Create the external state first, unless the user asks for the legacy layout
  let boot: BootstrapResult | undefined;
  if (!options.legacyState) {
    const { newId, adopt, confirm } = options;
    try {
      boot = bootstrapState({ root: targetDir, newId, adopt, confirm });
    } catch (err) {
      const hint = 'Use --legacy-state to keep state in the project instead.';
      return { errors: [pc.red(`✖ ${(err as Error).message} ${hint}`)], lines, failed: true };
    }
  }
  // Legacy layout: .ai/ must exist first, or the folder resolves to the notes folder.
  const legacyDir = path.join(targetDir, LEGACY_DIRS.state);
  if (options.legacyState) fs.mkdirSync(legacyDir, { recursive: true });
  const loc = resolveState(targetDir);
  const where = loc.stateDir;
  say(pc.dim(`State directory: ${where}`));
  if (boot) reportNotes(say, boot.notesMoved ?? [], boot.notesKept ?? [], where);
  if (options.legacyState) {
    const legacyLocal = path.join(targetDir, LEGACY_DIRS.settings);
    const notes = adoptNotes(targetDir, resolveStateHome(), legacyDir, legacyLocal);
    reportNotes(say, notes.moved, notes.kept, where);
  }
  if (boot) reportStraySettings(say, boot, loc.settingsDir);
  ensureSubagentsDir(targetDir);

  const engine = projectInfo.databaseOrm !== 'None detected' ? projectInfo.databaseOrm : 'PostgreSQL';
  const values = {
    PROJECT_NAME: projectInfo.projectName,
    TIMESTAMP: new Date().toISOString(),
    VERIFICATION_COMMAND: projectInfo.verificationCommand,
    DETECTED_DATABASE_ENGINE: engine,
  };

  // 3. Write .ai/context.md
  const build = (template: string) => buildContextContent(template, projectInfo);
  if (seedContext(templatesDir, targetDir, build, options.force)) {
    say(pc.green('✔ Created context.md'));
  } else {
    say(pc.dim('- Skipped existing context.md'));
  }

  const full = !options.lite;
  if (options.lite) {
    const seed = { templatesDir, targetDir, values, force: options.force };
    seedLite(say, seed);
  }

  // 4. Write .ai/db_schema.json
  const dbTemplate = readStateTemplate(templatesDir, targetDir, 'dbSchema');
  const dbContent = fillJsonTemplate(dbTemplate, values);
  if (full && seedContract(targetDir, 'db_schema', dbContent, { overwrite: options.force })) {
    say(pc.green('✔ Created db_schema.json')); // nativ-allow-state-literal: display text
  }

  // 5. Write .ai/api_contracts.json
  const apiTemplate = readStateTemplate(templatesDir, targetDir, 'apiContracts');
  const apiContent = fillJsonTemplate(apiTemplate, values);
  if (full && seedContract(targetDir, 'api_contracts', apiContent, { overwrite: options.force })) {
    say(pc.green('✔ Created api_contracts.json')); // nativ-allow-state-literal: display text
  }

  // 6. Write .ai/ui_specs.md
  if (full && seedUiSpecs(templatesDir, targetDir, { design: options.design, overwrite: options.force })) {
    say(pc.green('✔ Created ui_specs.md')); // nativ-allow-state-literal: display text
  }
  if (full) {
    const tasteShown = installTasteBundle(templatesDir, targetDir, options.force);
    say(pc.green(`✔ Installed design bundle ${tasteShown}/`));
  }

  // 7. Write .ai/master_plan.json
  const planTemplate = readStateTemplate(templatesDir, targetDir, 'plan');
  const planContent = fillJsonTemplate(planTemplate, values);
  if (full && planStore.seedPlan(targetDir, planContent, { overwrite: options.force })) {
    say(pc.green('✔ Created master_plan.json')); // nativ-allow-state-literal: display text
  }

  // 7. Write Sub-agent specifications
  const guides = full ? seedSubagentGuides(templatesDir, targetDir, options.force) : [];
  for (const file of guides) {
    say(pc.green(`✔ Created subagents/${file}`));
  }

  // 8. Write root CLAUDE.md
  const claudeSrc = path.join(templatesDir, 'CLAUDE.md');
  const claudeDest = path.join(targetDir, 'CLAUDE.md');
  if (options.projectFiles && fs.existsSync(claudeSrc) && (!fs.existsSync(claudeDest) || options.force)) {
    fs.writeFileSync(claudeDest, stampManaged(fs.readFileSync(claudeSrc, 'utf8')), 'utf8');
    say(pc.green('✔ Created CLAUDE.md (Project Manager Directive)'));
  }

  // 9. Write root GEMINI.md
  const geminiSrc = path.join(templatesDir, 'GEMINI.md');
  const geminiDest = path.join(targetDir, 'GEMINI.md');
  if (full && fs.existsSync(geminiSrc) && (!fs.existsSync(geminiDest) || options.force)) {
    fs.writeFileSync(geminiDest, stampManaged(fs.readFileSync(geminiSrc, 'utf8')), 'utf8');
    say(pc.green('✔ Created GEMINI.md (optional Gemini/Antigravity architect adapter)'));
  }

  // 10. Claude Code configuration: MCP server, hooks, permissions, agents, AGENTS.md. Merges; never overwrites.
  say(pc.yellow('Configuring Claude Code (MCP server, hooks, agents)...'));
  const clis = resolveSetupClis(options.cli, options.detectBinary);
  const setup = applySetup(targetDir, {
    gitVisibility: options.gitVisibility, clis, projectFiles: options.projectFiles,
  });
  for (const line of setupResultLines(setup)) say(line);

  const pendingRules = scanCodeStyle(say, targetDir);

  say(pc.bold(pc.cyan('\n✨ Pipeline Scaffolding Completed Successfully!\n')));
  say(pc.bold('Next Steps:'));
  say(pc.white(` 1. Run ${pc.green('claude')} in this directory and ask the ${pc.magenta('architect')} agent to ` +
    `design your contracts (database, API, UI). You approve each step.`));
  say(pc.white(` 2. The architect writes ${pc.cyan('db_schema.json')}, ` + // nativ-allow-state-literal: display text
    `${pc.cyan('api_contracts.json')}, ${pc.cyan('ui_specs.md')}, ` + // nativ-allow-state-literal
    `and ${pc.cyan('master_plan.json')} ` + // nativ-allow-state-literal
    `in ${pc.cyan(where)}.`));
  say(pc.white(` 3. Ask Claude to run ${pc.green('nativ task next')} and delegate each task to a ` +
    `${pc.magenta('worker')} agent; use ${pc.magenta('verifier')} for an independent check.`));
  say(pc.white(` On existing code, ask for the ${pc.magenta('explorer')} agent first: it maps the code for the ` +
    `architect. The ${pc.magenta('researcher')} looks things up; the ${pc.magenta('documenter')} updates docs after ` +
      `a milestone.`));
  for (const rule of pendingRules) {
    const cmd = `nativ style decide ${rule} --follow nativ|codebase`;
    say(pc.white(` Decide code style rule ${pc.cyan(rule)}: ${pc.green(cmd)}`));
  }
  say(pc.dim(` Run ${pc.white('nativ doctor')} any time, and after updating Claude Code, to confirm the integration ` +
    `is intact.\n`));
  return { errors: [], lines, failed: false };
}
