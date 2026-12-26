// Renders public/card.jpg, the picture that X and chat apps show next to a link. Run `npm run logo` first. Needs Google Chrome.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const file = (path) => new URL(`../${path}`, import.meta.url)
const inline = async (path, type) => `data:${type};base64,${await readFile(file(path), 'base64')}`
const font = await inline('node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2', 'font/woff2')
const mascot = await inline('public/logo-transparent.png', 'image/png')

const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-lcd-text'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(`
  <style>
    @font-face { font-family: Anton; src: url(${font}) }
    body { margin: 0; height: 630px; background: #000; color: #fff; font-family: Anton; text-transform: uppercase; overflow: hidden }
    h1 { position: absolute; left: 56px; top: 44px; margin: 0; font-weight: 400; font-size: 176px; line-height: 1.02 }
    img { position: absolute; right: 48px; bottom: 40px; width: 430px }
  </style>
  <h1>They won’t<br />see it<br />coming</h1>
  <img src="${mascot}" alt="" />
`)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: fileURLToPath(file('public/card.jpg')), type: 'jpeg', quality: 88 })
await browser.close()
