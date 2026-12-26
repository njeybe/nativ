import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

// Class names that a library or a code path adds at run time, so no source file spells them out.
const exceptions = new Map([
  ['lucide', 'lucide-react adds lucide-<icon> classes to every icon it renders'],
])

const trackedFiles = (pattern) =>
  execFileSync('git', ['ls-files', '-z', '--', pattern], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

const styleSheets = () =>
  trackedFiles('studio/src/styles').concat(trackedFiles('studio/src/live/live.css')).filter((file) =>
    file.endsWith('.css'),
  )

const codeTokens = () => {
  const code = trackedFiles('studio/src')
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => readFileSync(join(repo, file), 'utf8'))
    .join('\n')
  const tokens = new Set(code.match(/[A-Za-z_][\w-]*/g) ?? [])
  // Names built in code: `tone-${tone}` leaves the prefix, `${kind}-panel` the suffix.
  const prefixes = [...code.matchAll(/([A-Za-z_][\w-]*-)\$\{/g)].map(([, prefix]) => prefix)
  const suffixes = [...code.matchAll(/\}(-[A-Za-z_][\w-]*)/g)].map(([, suffix]) => suffix)
  return (name) =>
    tokens.has(name) ||
    prefixes.some((prefix) => name.startsWith(prefix)) ||
    suffixes.some((suffix) => name.endsWith(suffix))
}

// Splits a selector list on commas that are not inside parentheses, such as :is(a, b).
const splitSelectors = (prelude) => {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of prelude) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else current += char
  }
  parts.push(current.trim())
  return parts
}

// Each selector of each rule, with the line it starts on; at-rule preludes are skipped.
const selectorsOf = (css) => {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  const found = []
  for (const match of withoutComments.matchAll(/([^{}]+)\{/g)) {
    const prelude = match[1].trim()
    if (prelude.startsWith('@')) continue
    const line = withoutComments.slice(0, match.index).split('\n').length
    for (const selector of splitSelectors(prelude)) found.push({ selector, line })
  }
  return found
}

// Selectors inside :not(), :is(), :where() and :has() only match when the names are present,
// so only the names outside those functions decide whether a selector can match.
const namesOutside = (selector) =>
  [...selector.replace(/:(not|is|where|has)\([^()]*\)/g, '').matchAll(/[.#]([A-Za-z_][\w-]*)/g)].map(
    ([, name]) => name,
  )

test('every class styled in studio/src is named in the code of studio/src', () => {
  const named = codeTokens()
  const dead = []
  for (const file of styleSheets()) {
    for (const { selector, line } of selectorsOf(readFileSync(join(repo, file), 'utf8'))) {
      const missing = namesOutside(selector).filter(
        (name) => !named(name) && ![...exceptions.keys()].some((prefix) => name.startsWith(prefix)),
      )
      if (missing.length) dead.push(`${file}:${line} ${selector} (${missing.join(', ')})`)
    }
  }
  assert.deepEqual(dead, [], `Style rules that no code names. First: ${dead[0]}`)
})

test('every exception has a reason', () => {
  for (const [name, reason] of exceptions) assert.ok(reason.length > 0, `${name} has no reason`)
})
