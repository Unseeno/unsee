import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderChangelog } from '../scripts/changelog.ts'

const markdown = `# Changelog

What changed.

## v0.2: Explorer (27 December 2026)

### New
- The [explorer](https://unseeno.com/explorer/) lists trades.

## v0.1: Launch (27 December 2026)

The first version.
`

test('every version gets an anchor, its name and its date', () => {
  const { body } = renderChangelog(markdown)
  assert.match(body, /<section id="v0-2">\s*<h2>v0\.2: Explorer<\/h2>\s*<p class="date">27 December 2026<\/p>/)
  assert.match(body, /<section id="v0-1">/)
})

test('the menu links to every version, newest first', () => {
  assert.equal(renderChangelog(markdown).menu, '<a href="#v0-2">v0.2: Explorer</a>\n<a href="#v0-1">v0.1: Launch</a>')
})

test('the page brings its own title, and links to our site stay on it', () => {
  const { intro, body } = renderChangelog(markdown)
  assert.doesNotMatch(intro + body, /<h1/)
  assert.match(intro, /<p>What changed\.<\/p>/)
  assert.match(body, /href="\/explorer\/"/)
})

test('a heading without a version and a date stops the build', () => {
  assert.throws(() => renderChangelog('# Changelog\n\n## Next\n\nSoon.\n'), /Next/)
})
