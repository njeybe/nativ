// New untracked src files: the tracked-only module tests miss them until merge.
// Checks owner, deep imports and single writer for them, and proves the checks on fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const map = JSON.parse(fs.readFileSync(path.join(root, 'docs/architecture/module-map.json'), 'utf8'));
const facts = JSON.parse(fs.readFileSync(path.join(root, 'docs/architecture/module-facts.json'), 'utf8'));

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
}

function toRegex(glob) {
  const body = glob.split('**').map((s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'));
  return new RegExp(`^${body.join('.*')}$`);
}

const matches = (globs, file) => (globs ?? []).some((g) => toRegex(g).test(file));

const owners = Object.entries(map.modules).map(([name, m]) => ({
  name,
  kind: facts.groups[name]?.kind ?? 'module',
  owns: m.owns,
  except: m.except,
}));

const ownerOf = (file) => owners.find((o) => matches(o.owns, file) && !matches(o.except, file));
const isEntry = (name, file) => file === `src/modules/${name}/index.ts`;
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)'(\.{1,2}\/[^']+)'/g;
const WRITE_RE = /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|renameSync|rename)\b/;

function resolveImport(from, spec, known) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  const candidates = [base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}/index.ts`];
  return candidates.find((c) => known.has(c));
}

// Returns problems for `newFiles`; `known` is every src file, `read` gives a file's text.
function checkNewFiles(newFiles, known, read) {
  const problems = [];
  for (const file of newFiles) {
    const from = ownerOf(file);
    if (!from) {
      problems.push(`no module-map owner for ${file}`);
      continue;
    }
    const text = read(file);
    for (const m of text.matchAll(IMPORT_RE)) {
      const target = resolveImport(file, m[1], known);
      const to = target && ownerOf(target);
      if (!to || to.name === from.name) continue;
      if (to.kind === 'module' && !isEntry(to.name, target)) {
        problems.push(`deep import in ${file}: ${m[1]} reaches into ${to.name} (${target})`);
      }
      if (from.kind === 'module' && !map.modules[from.name].mayImport.includes(to.name)) {
        problems.push(`forbidden import in ${file}: ${from.name} -> ${to.name} (${target})`);
      }
    }
    if (!WRITE_RE.test(text)) continue;
    for (const [state, owner] of Object.entries(facts.stateOwners)) {
      if (!text.includes(path.posix.basename(state))) continue;
      if (from.name !== owner) problems.push(`single writer: ${file} writes ${state}, owner is ${owner}`);
    }
  }
  return problems;
}

// Fixtures: the checks catch what the tracked-only tests miss.
const fixtureFiles = {
  'src/modules/state/index.ts': '',
  'src/modules/state/inner.ts': '',
  'src/modules/plan/index.ts': '',
  'src/modules/plan/new-thing.ts': "import { x } from '../state/inner.js';\n",
  'src/modules/plan/writer.ts': "fs.writeFileSync('.ai/learnings.json', '');\n",
  'src/elsewhere/orphan.ts': '',
};
const known = new Set(Object.keys(fixtureFiles));
const fake = checkNewFiles(Object.keys(fixtureFiles), known, (f) => fixtureFiles[f]);
assert.ok(fake.some((p) => p.includes('no module-map owner for src/elsewhere/orphan.ts')), fake.join('\n'));
assert.ok(fake.some((p) => p.includes('new-thing.ts') && p.includes('../state/inner.js')), fake.join('\n'));
assert.ok(fake.some((p) => p.includes('single writer: src/modules/plan/writer.ts')), fake.join('\n'));

// Real run: untracked src files, resolved against all src files.
const untracked = git(['ls-files', '--others', '--exclude-standard', '--', 'src'])
  .filter((f) => f.endsWith('.ts'));
const all = new Set([...git(['ls-files', '--', 'src']), ...untracked].filter((f) => f.endsWith('.ts')));
const problems = checkNewFiles(untracked, all, (f) => fs.readFileSync(path.join(root, f), 'utf8'));
assert.deepEqual(problems, [], `new untracked files break the module map:\n${problems.join('\n')}`);

console.log(`module new files ok (${untracked.length} untracked checked)`);
