import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const internalWords = /\b(snapshots?|core|worktrees?|escalations?|schemas?|payloads?)\b/i

// Each exception names a file and an exact text. A file that is removed or renamed
// simply matches nothing, so the list never fails on a missing file.
const exceptions = [
  {
    file: 'studio/src/live/HostTools.tsx',
    text: 'Browse database tables, check for schema drift and preview migrations.',
    reason: 'Shown only inside the technical area',
  },
  {
    file: 'studio/src/live/HostTools.tsx',
    text: 'Decide sensitive requests at the computer’s terminal or in Core’s own pages.',
    reason: 'Shown only inside the technical area',
  },
  {
    file: 'studio/src/live/Progress.tsx',
    text: 'No tasks from this milestone are in the snapshot.',
    reason: 'File is used by nothing; task-554 deletes it',
  },
  {
    file: 'studio/src/live/overview/BlockedWork.tsx',
    text: 'Every task in the snapshot can proceed.',
    reason: 'File is used by nothing; task-554 deletes it',
  },
]

const trackedScreenFiles = () =>
  execFileSync('git', ['ls-files', '-z', '--', 'studio/src/live'], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter((file) => /\.tsx?$/.test(file) && !file.startsWith('studio/src/live/technical/'))

const withoutComments = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/^\s*\/\/.*$/gm, '')

const isShownText = (text) => text.includes(' ') && /^[A-Z]/.test(text)

const shownTexts = (line) => {
  const quoted = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`$\\]*)`/g
  const jsxText = /(?:^|>)([^<>{}=]+)/g
  const literals = [...line.matchAll(quoted)].map((match) => match[1] ?? match[2] ?? match[3])
  const texts = [...line.matchAll(jsxText)].map((match) => match[1])
  return [...literals, ...texts].map((text) => text.trim()).filter(isShownText)
}

const findInternalWords = (source, file) =>
  withoutComments(source)
    .split('\n')
    .flatMap((line, index) => shownTexts(line).map((text) => ({ file, line: index + 1, text })))
    .filter(({ text }) => internalWords.test(text))
    .filter(({ file, text }) => !exceptions.some((item) => item.file === file && item.text === text))

const findInRepo = () =>
  trackedScreenFiles().flatMap((file) =>
    findInternalWords(readFileSync(join(repo, file), 'utf8'), file),
  )

test('the scanner flags a shown text that holds an internal word', () => {
  const found = findInternalWords('<p>Snapshot is old</p>', 'sample.tsx')
  assert.deepEqual(found, [{ file: 'sample.tsx', line: 1, text: 'Snapshot is old' }])
})

test('the scanner skips code strings without a space and comments', () => {
  const source = "// Latest Snapshot here\nconst key = 'snapshot'\n"
  assert.deepEqual(findInternalWords(source, 'sample.ts'), [])
})

test('texts a person reads hold no internal words', () => {
  const found = findInRepo().map(({ file, line, text }) => `${file}:${line} "${text}"`)
  assert.deepEqual(found, [], 'Replace these with plain words or add an exception with a reason')
})
