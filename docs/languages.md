# Language files

A language file tells nativ how one programming language looks: which file extensions it uses and which code patterns mean a test, a skipped test or a focused test. A language file is one JSON file in `data/languages/`. Shipped today: JavaScript, Python, Go, Ruby, Java, Kotlin, C# and PHP.

## Fields

The format is defined in `src/core/languages/language-schema.ts`. It is strict: a field that is not listed here is an error.

- `id`: lowercase letters, digits and `-`, starting with a letter or digit. It must equal the file name without its json extension.
- `name`: a readable name.
- `formatVersion`: must be the number `1`.
- `extensions`: a list of at least one extension, each starting with a dot and written in lowercase letters or digits, such as py for Python files.
- `tests`: an object with four lists of patterns, all required:
  - `assertions`: patterns for a line that checks a result.
  - `cases`: patterns for a line that starts a test.
  - `skipped`: patterns for a test that is turned off.
  - `focused`: patterns for a test that runs alone.

Each pattern is a regular expression, written as a string. nativ compiles it with the `g` and `m` flags, so `^` matches the start of each line. A pattern that does not compile is an error, and the error names the file and the pattern.

## Worked example: the Python file

The shipped Python file is in the `data/languages/` folder. Its fields, one line each:

- `id` is `python`, so the file must be named after it.
- `name` is `Python`, the readable name.
- `formatVersion` is `1`, the only version there is.
- `extensions` holds one extension, the one for Python files. Every Python file is read with this language. No other language can claim it.
- `tests.assertions` has patterns for `assert` calls, `expect(...)`, `self.assert...` calls, `t.is(...)` style calls and Python's `assert` statement.
- `tests.cases` has patterns for `it(`, `test(`, `describe(`, `suite(` and `context(` calls, and for `def test_` functions.
- `tests.skipped` has patterns for `skip` and `todo` calls, `xit(`-style calls and `@pytest.mark.skip`.
- `tests.focused` has patterns for `.only(` calls and `fit(` or `fdescribe(` calls.

The file in the repository has the full patterns. Open it to see the exact text.

## Add a language

1. Copy the closest file in `data/languages/`.
2. Rename it to `<id>.json` and set `id` to the same value.
3. Set `name` and `extensions`. Make sure no other language already claims the extension. Two files that claim the same extension stop nativ from loading the folder.
4. Fill in the four `tests` lists. Use an empty list for a kind of test the language does not have.
5. Add the new id to the expected list in `tests/test-language-format.mjs`.
6. Run the build, then the language tests. The tests read the built code, so the build must run first:

```bash
npm run build
node tests/test-language-format.mjs
```

This test checks the format, the file names, the shared extensions and the shipped files. Also run `node tests/test-language-counts.mjs` when you change the patterns.

## What reads the files today

Only the test integrity check reads them. It uses the extension to decide which files are test code, and the patterns to count tests and assertions in a task's diff. See [Test integrity](reference.md#test-integrity).

## What does not read them yet

- Check packs are not read from these files. They still live in `packs/` (see [Check packs](check-packs.md)).
- Style, risk and the other parts of nativ still have their own lists.
- A project cannot add its own language file yet. Only the files in nativ's `data/languages/` are used.

[Back to the docs](../README.md)
