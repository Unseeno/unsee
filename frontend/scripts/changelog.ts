import { marked } from 'marked'

const SITE = 'https://unseeno.com/'

interface Changelog {
  intro: string
  /** Links to the versions. */
  menu: string
  body: string
}

/** Turns CHANGELOG.md into the parts of the changelog page. */
export function renderChangelog(markdown: string): Changelog {
  const [top = '', ...versions] = markdown.replaceAll('\r\n', '\n').split(/^## /m)
  const sections = versions.map((version) => {
    const [heading = '', ...text] = version.split('\n')
    const [, number, name, date] = heading.match(/^(v[\d.]+): (.+) \((.+)\)$/) ?? []
    if (!number || !name || !date) throw new Error(`The changelog needs headings like “v0.1: Launch (27 December 2026)”, not “${heading}”`)
    return { id: number.replaceAll('.', '-'), title: `${number}: ${name}`, date, html: toHtml(text.join('\n')) }
  })
  return {
    intro: toHtml(top.replace(/^# .+$/m, '')),
    menu: sections.map(({ id, title }) => `<a href="#${id}">${title}</a>`).join('\n'),
    body: sections.map(({ id, title, date, html }) => `<section id="${id}">\n<h2>${title}</h2>\n<p class="date">${date}</p>\n${html}</section>`).join('\n'),
  }
}

/** Links to our own pages stay on the copy of the site that shows them. */
function toHtml(markdown: string): string {
  return marked.parse(markdown, { async: false }).replaceAll(`href="${SITE}`, 'href="/')
}
