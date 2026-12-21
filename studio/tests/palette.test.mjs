import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const statusTokens = new Set(['--teal', '--coral', '--gold'])

test('only pass, fail and warning tokens may use color', () => {
  const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
  const declarations = css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)
  let checked = 0
  for (const [, name, value] of declarations) {
    if (statusTokens.has(name)) continue
    assert.doesNotMatch(value, /\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\(/i, name)
    for (const [, hex] of value.matchAll(/#([\da-f]+)\b/gi)) {
      const rgb = hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex
      const [r, g, b] = rgb.toLowerCase().match(/../g)
      assert.ok(r === g && g === b, `${name} uses #${hex}`)
      checked++
    }
  }
  assert.ok(checked > 0, 'Expected color tokens in tokens.css')
})
