import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import { renderChangelog } from './scripts/changelog.ts'

const SITE = 'https://unseeno.com/'
const PAGES = ['', 'agent/', 'blind-table/', 'chat/', 'wallet/', 'deals/', 'token/', 'explorer/', 'docs/', 'changelog/', 'app/']

/** Replaces `<!-- include name -->` with `src/partials/name.html` and marks the link to the current page. */
function partials(): Plugin {
  return {
    name: 'partials',
    transformIndexHtml: {
      order: 'pre',
      handler(html, { path }) {
        const page = path.replace(/index\.html$/, '')
        return html
          .replace(/<!-- include ([\w-]+) -->/g, (_, name) => readFileSync(`src/partials/${name}.html`, 'utf8').trim())
          .replaceAll(`<a href="${page}">`, `<a href="${page}" aria-current="page">`)
      },
    },
  }
}

/** Fills the changelog page from the CHANGELOG.md that GitHub shows. */
function changelog(): Plugin {
  return {
    name: 'changelog',
    transformIndexHtml: {
      order: 'pre',
      handler(html, { path }) {
        if (!path.startsWith('/changelog/')) return html
        const parts = renderChangelog(readFileSync('../CHANGELOG.md', 'utf8'))
        return html.replace(/<!-- changelog (menu|intro|body) -->/g, (_, part: keyof typeof parts) => parts[part])
      },
    },
  }
}

/** Where to report a security hole (RFC 9116). It must expire within a year, so every upload renews it. */
function securityContact(): string {
  const expires = new Date(Date.now() + 360 * 24 * 60 * 60 * 1_000).toISOString()
  return `# Please send a direct message, and do not post the details in public.
Contact: https://x.com/tradeunseeno
Expires: ${expires}
Preferred-Languages: en, id
Canonical: ${SITE}.well-known/security.txt
`
}

/** Tells search engines, link previews and security researchers about the site. Every page brings its own title and description. */
function discovery(): Plugin {
  return {
    name: 'discovery',
    transformIndexHtml(html, { path }) {
      const url = SITE + path.slice(1).replace(/index\.html$/, '')
      const title = html.match(/<title>(.+?)<\/title>/)?.[1]
      const description = html.match(/<meta\s+name="description"\s+content="([^"]+)"/)?.[1]
      if (!title || !description) throw new Error(`${path} needs a title and a description`)
      const properties = {
        'og:type': 'website',
        'og:site_name': 'Unseeno',
        'og:url': url,
        'og:title': title,
        'og:description': description,
        'og:image': `${SITE}card.jpg`,
        'og:image:width': '1200',
        'og:image:height': '630',
        'og:image:alt': 'They won’t see it coming. The Unseeno mascot, a ball of ink with a hat, looks to the side.',
      }
      return [
        { tag: 'link', attrs: { rel: 'canonical', href: url } },
        ...Object.entries(properties).map(([property, content]) => ({ tag: 'meta', attrs: { property, content } })),
        // X takes the title, the text and the picture from the properties above.
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        { tag: 'meta', attrs: { name: 'twitter:site', content: '@tradeunseeno' } },
      ]
    },
    generateBundle() {
      // The app asks search engines to leave it out.
      const urls = PAGES.filter((page) => page !== 'app/').map((page) => `  <url><loc>${SITE}${page}</loc></url>`)
      const sitemap = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', '']
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap.join('\n') })
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n` })
      this.emitFile({ type: 'asset', fileName: '.well-known/security.txt', source: securityContact() })
    },
  }
}

export default defineConfig({
  appType: 'mpa',
  plugins: [partials(), changelog(), discovery()],
  // The app shares code with the backend, and both must use the same copy of viem.
  resolve: { dedupe: ['viem'] },
  server: { fs: { allow: ['..'] } },
  build: { rolldownOptions: { input: PAGES.map((page) => `${page}index.html`) } },
})
