import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const screenFolders = ['activity', 'agents', 'decisions', 'models', 'overview', 'task-details', 'technical']

// Names two screens may both style at top level, each with the reason it is shared.
const exceptions = new Map([
  ['dashboard', 'the shared page base class; each screen adds its own modifier, such as .overview'],
])

const trackedStyleSheets = () =>
  execFileSync('git', ['ls-files', '-z', '--', 'studio/src/live'], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file.endsWith('.css') && screenFolders.includes(file.split('/')[3]))

// The first compound of a selector names the screen it belongs to, e.g. `.decision-list .x` gives decision-list.
const topLevelNames = (css) => {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const names = []
  for (const [, prelude] of withoutComments.matchAll(/([^{}]+)\{/g)) {
    for (const selector of prelude.split(',')) {
      const firstCompound = selector.trim().split(/[\s>+~]/)[0]
      for (const [, name] of firstCompound.matchAll(/\.([a-zA-Z_][\w-]*)/g)) names.push(name)
    }
  }
  return names
}

const foldersByName = () => {
  const folders = new Map()
  for (const file of trackedStyleSheets()) {
    const folder = file.split('/')[3]
    const css = readFileSync(join(repo, file), 'utf8')
    for (const name of topLevelNames(css)) {
      folders.set(name, new Set([...(folders.get(name) ?? []), folder]))
    }
  }
  return folders
}

test('no top-level class name is styled by two screen folders', () => {
  const clashes = [...foldersByName()]
    .filter(([name, folders]) => folders.size > 1 && !exceptions.has(name))
    .map(([name, folders]) => `${name} in ${[...folders].join(', ')}`)
  assert.deepEqual(clashes, [], `Screens style the same name: ${clashes.join('; ')}`)
})

test('every exception still shared by two screen folders and has a reason', () => {
  const folders = foldersByName()
  for (const [name, reason] of exceptions) {
    assert.ok(reason.length > 0, `${name} has no reason`)
    assert.ok(folders.get(name)?.size > 1, `${name} is no longer shared; remove its exception`)
  }
})
