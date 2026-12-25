import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { markSvg, wordmarkSvg } from '../src/server/studio-ui/shell/brand.ts';
import { renderStudioHtml } from '../src/server/studio-ui.ts';

// Run with `node --import tsx tests/test-studio-brand.mjs`. Reads tracked files only: no build, no download.
console.log('--- Studio brand: wordmark, app icon, favicon and theme ---');

const read = (file) => readFileSync(file, 'utf8');
const geometry = (svg) => ({
  viewBox: svg.match(/viewBox="([^"]+)"/)[1],
  paths: [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]),
  ellipses: [...svg.matchAll(/<ellipse ([^>]*?)\/>/g)].map((m) => m[1]),
  transforms: [...svg.matchAll(/transform="([^"]*)"/g)].map((m) => m[1]),
});
const rootFill = (svg) => svg.match(/<svg[^>]* fill="([^"]+)"/)[1];
// Each block of a media query, from its opening line to the closing brace on its own line.
const blocks = (css, query) => {
  const found = [];
  for (let at = css.indexOf(query); at !== -1; at = css.indexOf(query, at + 1)) {
    found.push(css.slice(at, css.indexOf('\n}', at) + 2));
  }
  return found;
};

// The dark asset, the Sun and Ink shared files and the inlined wordmark share one approved geometry.
const wordmark = geometry(read('assets/brand/nativ-dark.svg'));
assert.equal(wordmark.paths.length, 5, 'runner plus four letters');
const wordmarkCopies = {
  'nativ-light.svg': read('assets/brand/nativ-light.svg'),
  'studio/src/wordmark.svg': read('studio/src/wordmark.svg'),
  'studio/src/wordmark-ink.svg': read('studio/src/wordmark-ink.svg'),
  'inlined wordmark': wordmarkSvg,
};
for (const [name, svg] of Object.entries(wordmarkCopies)) {
  assert.deepEqual(geometry(svg), wordmark, `${name} has the approved wordmark geometry`);
}
assert.equal(rootFill(read('studio/src/wordmark.svg')), '#FFCE20', 'Sun wordmark file');
assert.equal(rootFill(read('studio/src/wordmark-ink.svg')), '#171417', 'Ink wordmark file');
assert.equal(rootFill(wordmarkSvg), 'currentColor', 'inlined wordmark takes its colour from CSS');
assert.match(read('studio/src/styles/base.css'), /\.studio\.light[^{]*\{\s*content: url\('\.\.\/wordmark-ink\.svg'\);/,
  'light theme shows the Ink file');
console.log('ok wordmark files');

// The app icon is Ink Runner on a Sun tile, the same artwork as studio/public/mark.svg.
const mark = read('studio/public/mark.svg');
const tile = '<rect width="512" height="512" rx="120" fill="#FFCE20"/>';
assert.deepEqual(geometry(markSvg), geometry(mark), 'app icon matches studio/public/mark.svg');
assert.equal(rootFill(markSvg), '#171417', 'Ink app icon');
assert.ok(markSvg.includes(tile) && mark.includes(tile), 'Sun tile in both');
console.log('ok app icon');

// The installable app is gone, so no PNG icon files and no install links remain.
const removedIcons = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'maskable.png'];
for (const file of removedIcons) {
  assert.equal(existsSync(`studio/public/${file}`), false, `studio/public/${file} is removed`);
}
const studioIndex = read('studio/index.html');
assert.ok(!studioIndex.includes('apple-touch-icon'), 'studio/index.html names no apple-touch-icon');
assert.ok(!studioIndex.includes('manifest'), 'studio/index.html names no manifest');
console.log('ok install icons removed');

console.log('--- Studio brand: rendered page, favicon and theme ---');
const html = renderStudioHtml({ version: '1.0.0' });
const brandStart = html.indexOf('<button type="button" class="brand"');
const brand = html.slice(brandStart, html.indexOf('</button>', brandStart) + '</button>'.length);

assert.ok(brand.includes('data-palette="open"'), 'palette button kept');
assert.ok(brand.includes('aria-label="nativ studio, open the command palette"'), 'accessible name kept');
assert.ok(brand.includes('title="v1.0.0"'), 'tooltip keeps the version');
assert.ok(brand.includes(wordmarkSvg), 'rendered wordmark is the inlined approved one');
assert.ok(brand.includes(`<span class="brand-mark" aria-hidden="true">${markSvg}</span>`), 'compact app icon');
assert.equal(brand.match(/<svg /g).length, 2, 'one wordmark and one app icon, nothing else');
assert.ok(brand.includes('<span class="nav-text brand-name">studio</span>'), 'studio label');
assert.ok(!/<span class="logo">|>n<\/span>/.test(html), 'old logo square and letter placeholder gone');
assert.ok(!html.includes('™'), 'no trademark symbol in the Studio page');
console.log('ok rendered brand');

// The theme script precedes the body, so check all markup outside scripts.
const scriptTag = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
const markup = html.replace(scriptTag, '');
const scripts = [...html.matchAll(scriptTag)].map((match) => match[1]).join('\n');
assert.ok(!markup.includes('viewBox="0 0 24 24"'), 'no 24px icons in the page markup');
assert.ok(scripts.includes('Studio.ui.line = function') && scripts.includes('|| 1.8'), 'canvas line icons ship');

// The favicon is the app icon as a data URI in the head: no request and no CSP change.
const icon = html.match(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)">/);
assert.ok(icon && html.indexOf(icon[0]) < html.indexOf('</head>'), 'favicon link sits in the head');
const prefix = 'data:image/svg+xml,';
assert.ok(icon[1].startsWith(prefix), 'favicon is a data URI');
assert.equal(decodeURIComponent(icon[1].slice(prefix.length)), markSvg, 'decoded favicon is the shared app icon');
assert.ok(!/<link[^>]+href="https?:/.test(html), 'no network favicon');
console.log('ok favicon');

// Ink on light, Sun on dark, and dark follows the OS when no theme is saved.
const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
assert.match(css, /\.bento-side \.brand \.wordmark \{[^}]*color: #171417/, 'Ink wordmark on light');
assert.match(css, /data-theme="dark"\] \.bento-side \.brand \.wordmark \{[^}]*color: #FFCE20/, 'Sun on dark');
const osDark = /dark\) \{ :root:not\(\[data-theme\]\) \.bento-side \.brand \.wordmark \{[^}]*color: #FFCE20/;
assert.match(css, osDark, 'Sun follows the OS dark scheme');
console.log('ok theme');

// Wide: wordmark only. Compact (up to 1399px): app icon only. Mobile (up to 720px): wordmark and label.
assert.match(css, /^\.brand-mark \{[^}]*display: none/m, 'app icon hidden by default');
const compact = blocks(css, '@media (max-width: 1399px)').join('\n');
assert.ok(compact.includes('.wordmark { display: none; }'), 'wordmark hidden when compact');
assert.ok(compact.includes('.bento-side .brand-mark { display: block; }'), 'app icon shown when compact');
assert.ok(compact.includes('.bento-side .brand .nav-text { display: none; }'), 'studio label hidden when compact');
const mobile = blocks(css, '@media (max-width: 720px)').join('\n');
assert.ok(mobile.includes('.wordmark { display: block; }'), 'wordmark shown on mobile');
assert.ok(mobile.includes('.bento-side .brand-mark { display: none; }'), 'app icon hidden on mobile');
assert.ok(mobile.includes('.bento-side .brand .nav-text { display: inline; }'), 'studio label shown on mobile');
console.log('ok responsive brand');

// Notice from before stays in force.
const readme = read('README.md');
assert.ok(readme.includes('Copyright (c) 2023 Phosphor Icons'), 'Phosphor Icons notice in README');

// Spec bans en and em dashes in Studio UI text, scripts and styles.
const dashAt = html.search(/[–—]/);
assert.equal(dashAt, -1, 'en/em dash in Studio HTML: ' + html.slice(Math.max(0, dashAt - 40), dashAt + 40));

console.log('ok studio brand');
