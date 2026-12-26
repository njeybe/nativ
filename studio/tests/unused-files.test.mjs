import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, extname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const codeExtensions = ['.ts', '.tsx', '.mjs', '.js']
const sourceExtensions = ['.ts', '.tsx']
const sourceRoots = ['studio/src/', 'studio/host/']
const entryFiles = ['studio/src/main.tsx', 'studio/host/server.ts', 'studio/host/child.ts']
const entryFolders = ['studio/tests/', 'studio/stories/', 'studio/.storybook/']
// Left over from task-579; each name is exempt only while a tracked file still has it.
const leftovers = ['Progress.tsx', 'overview/ActiveRuns.tsx', 'overview/BlockedWork.tsx']

// Deleted files still sit in the index until committed, so only files on disk count.
const trackedFiles = execFileSync('git', ['ls-files', '-z', '--', 'studio'], {
  cwd: repo,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file && existsSync(join(repo, file)))
const tracked = new Set(trackedFiles)

const isCodeFile = (file) => codeExtensions.includes(extname(file))
const hasRoot = (file, roots) => roots.some((root) => file.startsWith(root))

// Relative imports are resolved the way the bundler does: exact, then extensions, then index.
const resolve = (from, specifier) => {
  const base = posix.join(posix.dirname(from), specifier)
  const candidates = [
    base,
    ...codeExtensions.map((extension) => base + extension),
    ...sourceExtensions.map((extension) => `${base}/index${extension}`),
  ]
  return candidates.find((candidate) => tracked.has(candidate))
}

const importsOf = (file) => {
  const text = readFileSync(join(repo, file), 'utf8')
  return [...text.matchAll(/['"](\.{1,2}\/[^'"]+)['"]/g)]
    .map((match) => resolve(file, match[1]))
    .filter(Boolean)
}

const entries = trackedFiles.filter(
  (file) =>
    isCodeFile(file) && (entryFiles.includes(file) || hasRoot(file, entryFolders)),
)

const reached = new Set()
const queue = [...entries]
while (queue.length > 0) {
  const file = queue.pop()
  if (!reached.has(file)) {
    reached.add(file)
    queue.push(...importsOf(file))
  }
}

test('every studio source file is reached from main.tsx, a host entry, Storybook or a test', () => {
  const unreached = trackedFiles
    .filter((file) => hasRoot(file, sourceRoots) && sourceExtensions.includes(extname(file)))
    .filter((file) => !reached.has(file))
    .filter((file) => !leftovers.some((name) => file.endsWith('/' + name)))
  assert.deepEqual(
    unreached,
    [],
    `Not reached by any import, so unused: ${unreached.join(', ')}`,
  )
})
