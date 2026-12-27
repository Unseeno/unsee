import { marked } from 'marked'

const SITE = 'https://unseeno.com/'

interface Changelog {
  /** Links to the versions. */
  menu: string
  releases: string
}

/** Turns CHANGELOG.md into the parts of the changelog page. What stands above the first version is for readers on GitHub. */
export function renderChangelog(markdown: string): Changelog {
  const [, ...versions] = markdown.replaceAll('\r\n', '\n').split(/^## /m)
  const releases = versions.map((version) => {
    const [heading = '', ...text] = version.split('\n')
    const [, number, name, date] = heading.match(/^v([\d.]+): (.+) \((.+)\)$/) ?? []
    if (!number || !name || !date) throw new Error(`The changelog needs headings like “v0.1: Launch (27 December 2026)”, not “${heading}”`)
    return { id: `v${number.replaceAll('.', '-')}`, number, name, date, text: text.join('\n') }
  })
  return {
    menu: releases.map(({ id, number }) => `<a href="#${id}">${number}</a>`).join('\n'),
    releases: releases
      .map(
        ({ id, number, name, date, text }) => `<section class="release" id="${id}">
<a class="number" href="#${id}" aria-label="Link to version ${number}">${number}</a>
<div class="notes">
<h2>${name}</h2>
<p class="date">${date}</p>
${renderNotes(text)}
</div>
</section>`,
      )
      .join('\n'),
  }
}

function renderNotes(text: string): string {
  const [summary = '', ...groups] = text.split(/^(?=### )/m)
  return toHtml(summary) + groups.map((group) => `<div class="changes">\n${toHtml(group)}</div>`).join('\n')
}

/** Links to our own pages stay on the copy of the site that shows them. */
function toHtml(markdown: string): string {
  return marked.parse(markdown, { async: false }).replaceAll(`href="${SITE}`, 'href="/')
}
