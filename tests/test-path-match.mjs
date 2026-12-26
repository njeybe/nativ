import assert from 'node:assert/strict';
import { matchesTarget } from '../src/core/path-match.ts';

const yes = (pattern, files) => files.forEach((f) => {
  assert.equal(matchesTarget(f, pattern), true, `${pattern} ~ ${f}`);
});
const no = (pattern, files) => files.forEach((f) => {
  assert.equal(matchesTarget(f, pattern), false, `${pattern} !~ ${f}`);
});

// "**/" as a whole part: zero or more whole folders
yes('src/**/x.ts', ['src/x.ts', 'src/a/x.ts', 'src/a/b/x.ts']);
no('src/**/x.ts', ['src/ax.ts', 'src/a/bx.ts', 'src/x.tsx', 'other/src/x.ts']);

yes('**/*.ts', ['a.ts', 'src/a.ts', 'src/a/b.ts']);
no('**/*.ts', ['a.tsx', 'src/a.tsx']);

yes('**/x.ts', ['x.ts', 'src/x.ts', 'src/a/x.ts']);
no('**/x.ts', ['src/ax.ts', 'x.tsx']);

yes('a/**/b/**/c.ts', ['a/b/c.ts', 'a/q/b/c.ts', 'a/b/r/s/c.ts', 'a/q/b/r/c.ts']);
no('a/**/b/**/c.ts', ['a/bq/c.ts', 'a/b/c.tsx', 'ab/c.ts', 'a/q/xb/c.ts']);

// "**" at the end matches everything below, not the folder itself
yes('src/**', ['src/a', 'src/a/b.ts']);
no('src/**', ['src', 'srcx/a.ts']);
yes('**', ['a/b.ts', 'root.ts']);

// "**" that is not a whole path part keeps its old meaning
yes('a**/b', ['axyz/b', 'a/q/b', 'ab']);
no('a**/b', ['ac', 'xa/c']);

// names with dots and parentheses are literal
yes('src/(a).x/**/f.test(1).ts', ['src/(a).x/f.test(1).ts', 'src/(a).x/q/f.test(1).ts']);
no('src/(a).x/**/f.test(1).ts', ['src/(a)x/f.test(1).ts', 'src/(a).x/f_test(1).ts']);
yes('src/a.b/**/f.ts', ['src/a.b/f.ts']);
no('src/a.b/**/f.ts', ['src/aXb/f.ts']);

// "*" and "?" do not cross folders
yes('src/*.ts', ['src/a.ts']);
no('src/*.ts', ['src/a/b.ts']);
yes('src/?.ts', ['src/a.ts']);
no('src/?.ts', ['src/ab.ts', 'src/a/.ts']);

// entries without a wildcard are unchanged
yes('src/a.ts', ['src/a.ts']);
no('src/a.ts', ['src/a.tsx', 'src/a/a.ts']);
yes('src/', ['src/a/b.ts']);
no('src/', ['srcx/a.ts']);

// a long non-matching path is answered at once
const deep = `${'a/'.repeat(3000)}y.ts`;
const started = Date.now();
no('**/x.ts', [deep]);
no('src/**/x.ts', [`src/${'a/'.repeat(3000)}x.tsz`]);
no('a/**/b/**/c.ts', [`a/${'b/'.repeat(1500)}zz.ts`]);
assert.ok(Date.now() - started < 2000, 'glob match on a long path took too long');

console.log('test-path-match: ok');
