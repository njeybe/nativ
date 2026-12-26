import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { isDocPath, resolveState, resolveTargetPath, statePath } from '../modules/state/index.js';
import type { StateName } from '../modules/state/index.js';
import { isSettled } from '../modules/plan/index.js';
import { loadSettings, isPartEnabled } from '../modules/settings/index.js';
import { ROLE_GUIDES } from '../modules/setup/index.js';
import type { StyleSummary } from '../modules/app/index.js';
import {
  resolveSpecSlices, loadCodeStyle, codeStylePath, checkTask, styleStaleness,
} from '../modules/contracts/index.js';

type Say = (line: string) => void;

// Task ids live in each milestone's tasks and in the archived stub list.
function taskIdsOf(m: any): Array<[string, string]> {
  const live = Array.isArray(m?.tasks) ? m.tasks.map((t: any) => t?.id) : [];
  const stubs = Array.isArray(m?.archived?.taskIds) ? m.archived.taskIds : [];
  return [...live, ...stubs].filter((id) => typeof id === 'string').map((id) => [id, String(m.id)]);
}

// Prints an error per id held by more than one entry; returns true if any.
function reportDuplicates(say: Say, kind: string, pairs: Array<[string, string]>): boolean {
  const homes = new Map<string, string[]>();
  for (const [id, where] of pairs) homes.set(id, [...(homes.get(id) ?? []), where]);
  let found = false;
  for (const [id, where] of homes) {
    if (where.length < 2) continue;
    found = true;
    say(pc.red(`  ✖ Duplicate ${kind} id ${id} in ${where.join(', ')}`));
  }
  return found;
}

// A documenter task may target only doc paths; prints one error per offending file.
function checkDocumenterTargets(say: Say, milestones: any[]): boolean {
  let found = false;
  for (const t of milestones.flatMap((m) => (Array.isArray(m?.tasks) ? m.tasks : []))) {
    if (t?.assignedSubagent !== 'documenter' || !Array.isArray(t.targetFiles)) continue;
    for (const file of t.targetFiles.filter((f: string) => !isDocPath(f))) {
      say(pc.red(`  ✖ Documenter task ${t.id} targets a non-doc path: ${file}`));
      found = true;
    }
  }
  return found;
}

// An open task may not target a path that leaves the project; settled tasks are not judged.
function checkTargetPaths(say: Say, milestones: any[], root: string): boolean {
  let found = false;
  for (const t of milestones.flatMap((m) => (Array.isArray(m?.tasks) ? m.tasks : []))) {
    if (isSettled(t) || !Array.isArray(t?.targetFiles)) continue;
    for (const file of t.targetFiles.filter((f: unknown) => typeof f === 'string')) {
      const target = resolveTargetPath(root, file);
      if (target.ok) continue;
      say(pc.red(`  ✖ Task ${t.id}: ${target.message}`));
      found = true;
    }
  }
  return found;
}

function checkDuplicateIds(say: Say, milestones: any[]): boolean {
  const taskPairs = milestones.flatMap((m) => taskIdsOf(m));
  const milestonePairs = milestones.flatMap((m, i): Array<[string, string]> =>
    typeof m?.id === 'string' ? [[m.id, `position ${i + 1}`]] : [],
  );
  const taskDup = reportDuplicates(say, 'task', taskPairs);
  const milestoneDup = reportDuplicates(say, 'milestone', milestonePairs);
  return taskDup || milestoneDup;
}

// Strict mode: lists every plan check finding per open task; true if any.
function reportPlanCheck(say: Say, plan: any, root: string): boolean {
  let found = false;
  for (const m of plan.milestones) {
    for (const t of Array.isArray(m?.tasks) ? m.tasks : []) {
      if (isSettled(t)) continue;
      for (const f of checkTask(plan, t, root)) {
        say(pc.red(`  ✖ ${f.taskId} [${f.rule}] ${f.message}`));
        found = true;
      }
    }
  }
  return found;
}

export interface ValidateRun {
  lines: string[];
  failed: boolean;
}

/** Checks the contracts and returns the report lines; prints nothing. */
export function validateContracts(targetDirArg?: string, options: { strict?: boolean } = {}): ValidateRun {
  const targetDir = path.resolve(targetDirArg || process.cwd());
  const lines: string[] = [];
  const say: Say = (line) => lines.push(line);
  say(pc.bold(pc.cyan(`\n🔍 Validating AI Agent Workflow Contracts in: ${targetDir}\n`)));

  let hasErrors = false;
  const loc = resolveState(targetDir);
  // Project-relative path of a state name, with forward slashes for display.
  const rel = (name: StateName, ...more: string[]) =>
    path.relative(targetDir, path.join(statePath(loc, name), ...more)).split(path.sep).join('/');

  function checkFile(relPath: string, isJson = false) {
    const fullPath = path.join(targetDir, relPath);
    if (!fs.existsSync(fullPath)) {
      say(pc.red(`  ✖ Missing: ${relPath}`));
      hasErrors = true;
      return null;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    if (content.trim().length === 0) {
      say(pc.yellow(`  ⚠ Empty file: ${relPath}`));
      return null;
    }
    if (isJson) {
      try {
        const parsed = JSON.parse(content);
        say(pc.green(`  ✔ Valid JSON: ${relPath}`));
        return parsed;
      } catch (err: any) {
        say(pc.red(`  ✖ Malformed JSON in ${relPath}: ${err.message}`));
        hasErrors = true;
        return null;
      }
    }
    say(pc.green(`  ✔ Present: ${relPath}`));
    return content;
  }

  function checkArchive(m: any): boolean {
    const archiveRel = rel('archiveDir', `${m.id}.json`);
    let saved: any;
    try {
      saved = JSON.parse(fs.readFileSync(path.join(targetDir, archiveRel), 'utf8'));
    } catch (err: any) {
      say(pc.red(`  ✖ Archive file of ${m.id} is missing or unreadable: ${archiveRel} (${err.message})`));
      return false;
    }
    const ids = Array.isArray(saved?.tasks) ? saved.tasks.map((t: any) => t.id) : null;
    if (saved?.id !== m.id || JSON.stringify(ids) !== JSON.stringify(m.archived.taskIds)) {
      say(pc.red(`  ✖ ${archiveRel} does not match the archived stub of ${m.id}`));
      return false;
    }
    say(pc.green(`  ✔ Archive matches: ${archiveRel}`));
    return true;
  }

  // Directives tell agents how to work; they are guidance, not contracts.
  // GEMINI.md is only an optional adapter guide.
  say(pc.bold('1. Directives:'));
  const directives = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'].filter((f) => fs.existsSync(path.join(targetDir, f)));
  for (const file of directives) checkFile(file);
  if (!directives.length) {
    say(pc.yellow('  ⚠ No directive file (AGENTS.md, CLAUDE.md). Agents will not be told the workflow; run `nativ ' +
      'setup` to add them.'));
  }

  // Lite projects have no contract files, so those checks wait until contracts is on.
  const parts = loadSettings(targetDir).parts;
  const contractsOn = isPartEnabled(parts, 'contracts');
  say(pc.bold('\n2. Core Specification Contracts:'));
  if (contractsOn) {
    checkFile(rel('context'));
    checkFile(rel('dbSchema'), true);
    checkFile(rel('apiContracts'), true);
  } else {
    say(pc.dim('  Skipped: the contracts part is off.'));
  }
  // ui_specs ships with the design part
  if (isPartEnabled(parts, 'design')) checkFile(rel('uiSpecs'));
  const plan = checkFile(rel('plan'), true);

  if (plan) {
    if (!Array.isArray(plan.milestones)) {
      say(pc.red(`  ✖ ${rel('plan')} missing \`milestones\` array`));
      hasErrors = true;
    }
  }

  if (plan && Array.isArray(plan.milestones)) {
    const specWarnings: string[] = [];
    for (const m of plan.milestones) {
      for (const t of Array.isArray(m?.tasks) ? m.tasks : []) {
        if (!Array.isArray(t?.specRefs) || !t.specRefs.length) continue;
        for (const w of resolveSpecSlices(targetDir, t.specRefs).warnings) specWarnings.push(`${t.id}: ${w}`);
      }
    }
    for (const w of specWarnings) say(pc.yellow(`  ⚠ ${w}`));
  }

  if (plan && Array.isArray(plan.milestones)) {
    if (checkDuplicateIds(say, plan.milestones)) hasErrors = true;
    if (checkDocumenterTargets(say, plan.milestones)) hasErrors = true;
    if (checkTargetPaths(say, plan.milestones, targetDir)) hasErrors = true;
    for (const m of plan.milestones) {
      if (m?.archived && !checkArchive(m)) hasErrors = true;
    }
  }

  if (options.strict && plan && Array.isArray(plan.milestones)) {
    say(pc.bold('\nPlan check (strict):'));
    if (reportPlanCheck(say, plan, targetDir)) hasErrors = true;
    else say(pc.green('  ✔ No plan check findings'));
  }

  const escalationPath = statePath(loc, 'escalations');
  if (fs.existsSync(escalationPath)) {
    const escData = checkFile(rel('escalations'), true);
    if (escData && !Array.isArray(escData.escalations)) {
      say(pc.red(`  ✖ ${rel('escalations')} missing \`escalations\` array`));
      hasErrors = true;
    }
  }

  if (fs.existsSync(codeStylePath(targetDir))) {
    const { problems } = loadCodeStyle(targetDir);
    if (!problems.length) say(pc.green(`  ✔ Valid code style: ${rel('codeStyle')}`));
    for (const p of problems) say(pc.red(`  ✖ ${rel('codeStyle')}: ${p}`));
    if (problems.length) hasErrors = true;
  }

  say(pc.bold('\n3. Sub-agent Profiles:'));
  if (isPartEnabled(parts, 'roles')) {
    say(pc.dim('  Core Units:'));
    for (const f of ROLE_GUIDES) checkFile(rel('subagentsDir', f));
  } else {
    say(pc.dim('  Skipped: the roles part is off.'));
  }

  say(pc.dim('  Specialized Units:'));
  const specializedProfiles = [
    'architect.md',
    'flutter-developer.md',
    'devops-agent.md',
    'security-auditor.md',
    'db-migration.md',
  ];
  for (const profile of specializedProfiles) {
    const profileRel = rel('subagentsDir', profile);
    if (fs.existsSync(path.join(targetDir, profileRel))) {
      checkFile(profileRel);
    }
  }

  if (hasErrors) {
    say(pc.bold(pc.red('\n✖ Workflow contracts validation failed with errors.')));
  } else {
    say(pc.bold(pc.green('\n✔ All contracts and specifications are valid and orchestration-ready!\n')));
  }
  return { lines, failed: hasErrors };
}

/** Null when there is no usable .ai/code_style.json. */
export function styleSummary(root: string): StyleSummary | null {
  const style = loadCodeStyle(root).file;
  if (!style) return null;
  const age = styleStaleness(root, style);
  return {
    commit: style.scannedAt?.commit ?? null,
    behind: age ? age.behind : null,
    stale: age ? age.stale : false,
    pending: style.decisions.filter((d) => d.status === 'pending').map((d) => d.rule),
  };
}
