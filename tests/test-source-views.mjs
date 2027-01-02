// Source views: comments and string contents blanked, with every offset and line break kept.
import assert from 'node:assert/strict';
import { loadShippedLanguages } from '../dist/core/languages/language-loader.js';
import { parseLanguage } from '../dist/core/languages/language-schema.js';
import { sourceViews } from '../dist/core/languages/source-views.js';
import * as state from '../dist/modules/state/index.js';

// What a blanked stretch looks like: spaces, with its line breaks kept.
const blank = (text) => text.replace(/[^\r\n]/g, ' ');

const clike = parseLanguage({
  id: 'clike',
  name: 'C-like',
  formatVersion: 1,
  extensions: ['.cl'],
  syntax: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    strings: [
      { open: '"', close: '"', escape: '\\' },
      { open: "'", close: "'", escape: '\\' },
      { open: '`', close: '`', multiline: true, escape: '\\' },
    ],
  },
}, 'clike.json');

const python = parseLanguage({
  id: 'pyish',
  name: 'Python-like',
  formatVersion: 1,
  extensions: ['.py2'],
  syntax: {
    lineComments: ['#'],
    blockComments: [],
    strings: [
      { open: '"""', close: '"""', multiline: true, escape: '\\' },
      { open: "'''", close: "'''", multiline: true, escape: '\\' },
      { open: '"', close: '"', escape: '\\' },
      { open: "'", close: "'", escape: '\\' },
    ],
  },
}, 'pyish.json');

const plain = parseLanguage({
  id: 'plain',
  name: 'Plain',
  formatVersion: 1,
  extensions: ['.pl'],
}, 'plain.json');

// A file without syntax: both views are the source itself.
{
  const source = '// not a comment\n"quoted" /* kept */\r\n';
  assert.deepEqual(sourceViews(source, plain), { code: source, text: source });
}

// Comments are blanked in both views.
{
  const source = 'x = 1; // note\ny = 2;';
  const views = sourceViews(source, clike);
  assert.equal(views.text, `x = 1; ${blank('// note')}\ny = 2;`);
  assert.equal(views.code, views.text);
}

// A comment marker inside a string is not a comment. A quote inside a comment opens no string.
{
  const source = 's = "// not a comment"; // real\n// it\'s "fine"\nnext = \'x\';';
  const views = sourceViews(source, clike);
  assert.equal(
    views.text,
    `s = "// not a comment"; ${blank('// real')}\n${blank('// it\'s "fine"')}\nnext = 'x';`,
  );
  assert.equal(
    views.code,
    `s = "${blank('// not a comment')}"; ${blank('// real')}\n${blank('// it\'s "fine"')}\n`
      + `next = '${blank('x')}';`,
  );
}

// Nested quotes and escaped quotes close only at their own quote.
{
  const source = String.raw`a = "it's \"quoted\" here"; b = 'say "hi"'; c = "ends \\"; d = 'it\'s';`;
  const views = sourceViews(source, clike);
  assert.equal(views.text, source);
  assert.equal(views.code, [
    'a = "', blank(String.raw`it's \"quoted\" here`), '"; b = \'', blank('say "hi"'),
    '\'; c = "', blank(String.raw`ends \\`), '"; d = \'', blank(String.raw`it\'s`), "';",
  ].join(''));
}

// A block comment over several lines keeps its line breaks.
{
  const source = 'a /* one\n two */ b\n/* three */c';
  const expected = `a ${blank('/* one\n two */')} b\n${blank('/* three */')}c`;
  assert.equal(sourceViews(source, clike).text, expected);
  assert.equal(sourceViews(source, clike).code, expected);
}

// An unterminated block comment runs to the end of the file.
{
  const source = 'a /* b\nc';
  assert.equal(sourceViews(source, clike).code, `a ${blank('/* b\nc')}`);
}

// CRLF line ends stay as they are, and a string that is not multiline ends at the line end.
{
  const source = 'x = "a"; // c\r\ny = "b";\r\nz = "open\r\nw = 1';
  const views = sourceViews(source, clike);
  assert.equal(views.text, `x = "a"; ${blank('// c')}\r\ny = "b";\r\nz = "open\r\nw = 1`);
  assert.equal(
    views.code,
    `x = "${blank('a')}"; ${blank('// c')}\r\ny = "${blank('b')}";\r\n`
      + `z = "${blank('open')}\r\nw = 1`,
  );
}

// Python triple quotes span lines, and a marker inside them is not a comment.
{
  const source = 'doc = """first "quoted" line\n# not a comment\nlast"""  # real\nafter = \'x\'\n';
  const body = 'first "quoted" line\n# not a comment\nlast';
  const views = sourceViews(source, python);
  assert.equal(
    views.text,
    `doc = """first "quoted" line\n# not a comment\nlast"""  ${blank('# real')}\nafter = 'x'\n`,
  );
  assert.equal(
    views.code,
    `doc = """${blank(body)}"""  ${blank('# real')}\nafter = '${blank('x')}'\n`,
  );
}

// The longest marker wins: """ is a triple quote, not an empty string followed by a quote.
{
  const source = 's = """x""" + "y"; t = \'\'\'a\'b\'\'\'';
  assert.equal(
    sourceViews(source, python).code,
    `s = """${blank('x')}""" + "${blank('y')}"; t = '''${blank("a'b")}'''`,
  );
  assert.equal(sourceViews(source, python).text, source);
}

// A string that is not multiline ends at its line end; a template string runs across lines.
{
  const source = 's = "abc\nt = \'x\'';
  assert.equal(sourceViews(source, clike).code, `s = "${blank('abc')}\nt = '${blank('x')}'`);
}
{
  const source = 'a = `one\ntwo` + "three"';
  assert.equal(
    sourceViews(source, clike).code,
    `a = \`${blank('one\ntwo')}\` + "${blank('three')}"`,
  );
}

// A backslash before a line break does not join the next line to a string that is not multiline.
{
  const source = 's = "abc\\\nt = 1';
  assert.equal(sourceViews(source, clike).code, `s = "${blank('abc\\')}\nt = 1`);
}

// A quote inside a regular expression literal blanks no more than the rest of its line.
{
  const source = 'const re = /"/; const y = 1;\nz = "ok";';
  const views = sourceViews(source, clike);
  assert.equal(views.text, source);
  assert.equal(
    views.code,
    `const re = /"${blank('/; const y = 1;')}\nz = "${blank('ok')}";`,
  );
}

// A JavaScript pattern: a backtick, a quote or a comment marker inside it blanks only the pattern.
const javascript = loadShippedLanguages().find((l) => l.id === 'javascript');
{
  const source = 'const a = s.replace(/`/g, "");\nconst b = `kept`;\nexpect(b).toBe(1);';
  const views = sourceViews(source, javascript);
  assert.equal(views.text, source);
  assert.equal(views.code, [
    'const a = s.replace(/', blank('`'), '/g, "");\n',
    'const b = `', blank('kept'), '`;\n',
    'expect(b).toBe(1);',
  ].join(''));
}
{
  const source = 'const re = /"/; const y = 1;\nz = "ok";';
  assert.equal(sourceViews(source, javascript).code, [
    'const re = /', blank('"'), '/; const y = 1;\nz = "', blank('ok'), '";',
  ].join(''));
}
{
  const source = 'const star = /[/*]/g; // real\nnext();';
  const views = sourceViews(source, javascript);
  assert.equal(views.text, `const star = /[/*]/g; ${blank('// real')}\nnext();`);
  assert.equal(views.code, `const star = /${blank('[/*]')}/g; ${blank('// real')}\nnext();`);
}

// A slash inside a character class does not end the pattern; an escaped slash does not either.
{
  const source = 'const ok = /[/]+/.test(s);';
  assert.equal(sourceViews(source, javascript).code, `const ok = /${blank('[/]+')}/.test(s);`);
}
{
  const source = String.raw`const path = /a\/b/; const c = 1;`;
  const views = sourceViews(source, javascript);
  assert.equal(views.code, ['const path = /', blank(String.raw`a\/b`), '/; const c = 1;'].join(''));
  assert.equal(views.text, source);
}

// A slash after a name, a number or a closing bracket divides; no pattern starts there.
{
  const source = 'const d = a / b / c;\nconst e = (a + b) / 2 / c;\nconst f = items[0] / 2 / n;';
  assert.equal(sourceViews(source, javascript).code, source);
}

// After return, a comma or an opening bracket a slash starts a pattern, and so does a line start.
{
  const source = 'function f(s) { return /`/.test(s); }\nconst list = [/"/, 1];\n/x/.test(s);';
  assert.equal(sourceViews(source, javascript).code, [
    'function f(s) { return /', blank('`'), '/.test(s); }\nconst list = [/', blank('"'),
    '/, 1];\n/', blank('x'), '/.test(s);',
  ].join(''));
}

// A slash with no closing slash on its line is a plain character; the next line is read as code.
{
  const source = 'const half = /2;\nconst s = "x";';
  assert.equal(sourceViews(source, javascript).code, `const half = /2;\nconst s = "${blank('x')}";`);
}

// A comment marker where an expression starts is still a comment, not the start of a pattern.
{
  const source = 'const y = /* a / b */ 2;\n  // c / d\nz = 1;';
  const text = `const y = ${blank('/* a / b */')} 2;\n  ${blank('// c / d')}\nz = 1;`;
  assert.equal(sourceViews(source, javascript).text, text);
  assert.equal(sourceViews(source, javascript).code, text);
}

// Ruby: a hash sign inside a pattern is not a comment, and a hash sign after one still is.
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = "name.gsub(/#/, '') # strip\nnext";
  const views = sourceViews(source, ruby);
  assert.equal(views.text, `name.gsub(/#/, '') ${blank('# strip')}\nnext`);
  assert.equal(views.code, `name.gsub(/${blank('#')}/, '') ${blank('# strip')}\nnext`);
}

// Ruby: a tilde before a pattern, as in x =~ /#/, starts one too, so its hash sign is not a comment.
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = 'if x =~ /#/ then y # note\nend';
  const views = sourceViews(source, ruby);
  assert.equal(views.text, `if x =~ /#/ then y ${blank('# note')}\nend`);
  assert.equal(views.code, `if x =~ /${blank('#')}/ then y ${blank('# note')}\nend`);
}

// Ruby: =begin opens a comment only at a line start, so "x =begin" and "x ||= begin" are code.
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = 'a = 1\n=begin\nit "old" do\nend\n=end\nb = 2';
  const views = sourceViews(source, ruby);
  assert.equal(views.text, `a = 1\n${blank('=begin\nit "old" do\nend\n=end')}\nb = 2`);
  assert.equal(views.code, views.text);
}
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = 'x =begin\nit "kept" do\nend\nx ||= begin\n  1\nend';
  assert.equal(sourceViews(source, ruby).text, source);
}
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = '=begin\nx = "a"\n=end\ny = 1';
  assert.equal(sourceViews(source, ruby).text, `${blank('=begin\nx = "a"\n=end')}\ny = 1`);
}

// Ruby: "=end" closes a block comment only at a line start; one in the middle of a line does not.
{
  const ruby = loadShippedLanguages().find((l) => l.id === 'ruby');
  const source = '=begin\nx = 1 =end\nit "kept" do\nend\n=end\nb = 2';
  const comment = blank('=begin\nx = 1 =end\nit "kept" do\nend\n=end');
  assert.equal(sourceViews(source, ruby).text, `${comment}\nb = 2`);
  assert.equal(sourceViews(source, ruby).code, `${comment}\nb = 2`);
}

// PHP: "#" starts a line comment, but "#[" starts an attribute such as #[Test], which is code.
{
  const php = loadShippedLanguages().find((l) => l.id === 'php');
  const source = '$a = 1; # note\n#[Test]\npublic function adds() {}';
  const views = sourceViews(source, php);
  assert.equal(views.text, `$a = 1; ${blank('# note')}\n#[Test]\npublic function adds() {}`);
  assert.equal(views.code, views.text);
}
{
  const php = loadShippedLanguages().find((l) => l.id === 'php');
  const source = '#[Test] # real note\n$s = "# kept"; # note';
  const expected = `#[Test] ${blank('# real note')}\n$s = "# kept"; ${blank('# note')}`;
  assert.equal(sourceViews(source, php).text, expected);
}

// Whatever the language, each view keeps the length and every line break of the source.
{
  const source = 'a = "x // y" /* z\n */ `t\n${u}` \'q\r\n\'; // end\r\n';
  for (const view of Object.values(sourceViews(source, clike))) {
    assert.equal(view.length, source.length);
    for (let i = 0; i < source.length; i += 1) {
      if (source[i] === '\n' || source[i] === '\r') assert.equal(view[i], source[i], `offset ${i}`);
      else assert.ok(view[i] === source[i] || view[i] === ' ', `offset ${i}`);
    }
  }
}

// The state module exposes the same function for the rest of the program.
assert.equal(state.sourceViews, sourceViews);

console.log('source-views ok');
