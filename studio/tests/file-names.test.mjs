import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const roots = ['studio/src', 'studio/host', 'src']

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z', '--', ...roots], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

const stem = (file) => basename(file, extname(file))

test('no two tracked files in one folder differ only in case', () => {
  const groups = new Map()
  for (const file of trackedFiles()) {
    const key = `${dirname(file)}/${stem(file).toLowerCase()}`
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  const clashes = [...groups.values()]
    .filter((files) => new Set(files.map(stem)).size > 1)
    .map((files) => files.join(' and '))
  assert.deepEqual(clashes, [], `Files differ only in case: ${clashes.join('; ')}`)
})
