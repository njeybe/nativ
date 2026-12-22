import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const studioRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const srcRoot = resolve(studioRoot, 'src')
const entry = resolve(srcRoot, 'live/LiveStudio.tsx')
// Matches `import x from`, `import type {..} from`, `export .. from` and bare `import './x'`.
const importPattern =
  /(?:import|export)\s+(?:type\s+)?[^'";]*?from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/g
const suffixes = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']

function resolveImport(from, specifier) {
  const base = resolve(dirname(from), specifier)
  const found = suffixes.map((suffix) => base + suffix).find((path) => existsSync(path))
  assert.ok(found, `${relative(studioRoot, from)} imports missing module ${specifier}`)
  return found
}

function staticImports(file) {
  const source = readFileSync(file, 'utf8')
  const specifiers = [...source.matchAll(importPattern)].map(([, from, bare]) => from ?? bare)
  return specifiers
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => resolveImport(file, specifier))
}

function isSampleData(file) {
  return relative(srcRoot, file).split(sep)[0] === 'data'
}

test('Live screens never reach the sample data through static imports', () => {
  const seen = new Set([entry])
  const queue = [entry]
  const violations = []
  while (queue.length > 0) {
    const file = queue.shift()
    for (const target of staticImports(file)) {
      if (isSampleData(target)) {
        violations.push(`${relative(studioRoot, file)} imports ${relative(studioRoot, target)}`)
        continue
      }
      if (seen.has(target)) continue
      seen.add(target)
      queue.push(target)
    }
  }
  assert.deepEqual(violations, [], 'Live code must not import src/data:\n' + violations.join('\n'))
})
