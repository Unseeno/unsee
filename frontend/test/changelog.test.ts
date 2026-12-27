import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderChangelog } from '../scripts/changelog.ts'

const markdown = `# Changelog

What changed.

## v0.2: Explorer (27 December 2026)

### New
- The [explorer](https://unseeno.com/explorer/) lists trades.

### Fixed
- A thing.

## v0.1: Launch (27 December 2026)

The first version.
`

test('every version gets an anchor, its number, its name and its date', () => {
  const { releases } = renderChangelog(markdown)
  assert.match(releases, /<section class="release" id="v0-2">\s*<a class="number" href="#v0-2" aria-label="Link to version 0\.2">0\.2<\/a>/)
  assert.match(releases, /<h2>Explorer<\/h2>\s*<p class="date">27 December 2026<\/p>/)
  assert.match(releases, /id="v0-1"/)
})

test('changes stay with the heading they were written under', () => {
  const { releases } = renderChangelog(markdown)
  assert.match(releases, /<div class="changes">\s*<h3>New<\/h3>\s*<ul>\s*<li>The .+? lists trades\.<\/li>\s*<\/ul>\s*<\/div>\s*<div class="changes">\s*<h3>Fixed<\/h3>/)
  assert.match(releases, /<p>The first version\.<\/p>/)
})

test('the menu links to every version, newest first', () => {
  assert.equal(renderChangelog(markdown).menu, '<a href="#v0-2">0.2</a>\n<a href="#v0-1">0.1</a>')
})

test('links to our site stay on it', () => {
  assert.match(renderChangelog(markdown).releases, /href="\/explorer\/"/)
})

test('a heading without a version and a date stops the build', () => {
  assert.throws(() => renderChangelog('# Changelog\n\n## Next\n\nSoon.\n'), /Next/)
})
