import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const roots = ['studio/src', 'studio/host', 'src']
const codeExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'])

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z', '--', ...roots], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

// Code files are imported without an extension, so their stems must not differ in case.
// Other files are always imported with their extension, so the full name counts.
const importKey = (file) => {
  const isCode = codeExtensions.has(extname(file))
  const name = isCode ? basename(file, extname(file)) : basename(file)
  return `${dirname(file)}/${name.toLowerCase()}`
}

const clashGroups = (files) => {
  const groups = new Map()
  for (const file of files) {
    const key = importKey(file)
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  return [...groups.values()].filter((group) => new Set(group.map((file) => basename(file))).size > 1)
}

const clash = (...files) => clashGroups(files).length > 0

test('no two tracked files in one folder clash on a case-insensitive disk', () => {
  const clashes = clashGroups(trackedFiles()).map((files) => files.join(' and '))
  assert.deepEqual(clashes, [], `Files clash on Windows: ${clashes.join('; ')}`)
})

test('a code pair that breaks an extensionless import clashes', () => {
  assert.equal(clash('studio/src/Inbox.tsx', 'studio/src/inbox.ts'), true)
})

test('a component beside its style sheet does not clash', () => {
  assert.equal(clash('studio/src/Technical.tsx', 'studio/src/technical.css'), false)
})

test('a case-only pair of non-code files clashes', () => {
  assert.equal(clash('studio/src/logo.svg', 'studio/src/Logo.svg'), true)
})

test('equal names in different folders do not clash', () => {
  assert.equal(clash('studio/src/a/Logo.svg', 'studio/src/b/Logo.svg'), false)
})
