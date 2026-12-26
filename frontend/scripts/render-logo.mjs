// Renders the logo, the browser icons and the large pictures for other websites from the creature's shader. Needs Google Chrome.
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { FRAGMENT, VERTEX } from '../src/creature/shader.ts'

const PUBLIC = new URL('../public/', import.meta.url)
const INK = '#6675ff'
const SIDE = 1_600

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
const files = await page.evaluate(render, {
  vertex: VERTEX,
  fragment: FRAGMENT.replace('#version 300 es\n', '#version 300 es\n#define LOGO\n'),
  side: SIDE,
  background: INK,
})
await browser.close()
for (const [name, content] of Object.entries(files)) await writeFile(new URL(name, PUBLIC), Buffer.from(content, 'base64'))

/** Runs in the browser. Returns the files as base64. */
function render({ vertex, fragment, side, background }) {
  const surface = new OffscreenCanvas(side, side)
  const gl = surface.getContext('webgl2', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true })
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(gl.getAttribLocation(program, 'corner'))
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'corner'), 2, gl.FLOAT, false, 0, 0)
  gl.viewport(0, 0, side, side)
  gl.uniform2f(gl.getUniformLocation(program, 'size'), side, side)
  gl.uniform1f(gl.getUniformLocation(program, 'eyelids'), 1)
  // A look to the side, which also keeps the reflection of the lamp away from the eye.
  gl.uniform2f(gl.getUniformLocation(program, 'gaze'), -1, 0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)

  const flat = new OffscreenCanvas(side, side).getContext('2d')
  flat.drawImage(surface, 0, 0)
  const box = visibleBox(flat.getImageData(0, 0, side, side).data)
  return Promise.all([
    save('logo.webp', draw(Math.round((176 * box.width) / box.height), 176, 1)),
    save('icon.png', draw(96, 96, 0.92, (context) => context.arc(48, 48, 48, 0, 7))),
    save('apple-touch-icon.png', draw(180, 180, 0.86, (context) => context.rect(0, 0, 180, 180))),
    // Other websites cut these to a circle, so the head keeps clear of the corners.
    save('logo-blue.png', draw(1000, 1000, 0.78, (context) => context.rect(0, 0, 1000, 1000))),
    save('logo-black.png', draw(1000, 1000, 0.78, (context) => context.rect(0, 0, 1000, 1000), '#000000')),
    save('logo-transparent.png', draw(1000, 1000, 1)),
  ]).then(Object.fromEntries)

  function visibleBox(pixels) {
    let [left, top, right, bottom] = [side, side, 0, 0]
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        if (pixels[(y * side + x) * 4 + 3] === 0) continue
        left = Math.min(left, x)
        right = Math.max(right, x + 1)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y + 1)
      }
    }
    return { left, top, width: right - left, height: bottom - top }
  }

  /** The head in the middle, filling `share` of the picture, on the shape that `outline` draws. */
  function draw(width, height, share, outline, color = background) {
    const context = new OffscreenCanvas(width, height).getContext('2d')
    if (outline) {
      outline(context)
      context.fillStyle = color
      context.fill()
    }
    const scale = share * Math.min(width / box.width, height / box.height)
    const [w, h] = [box.width * scale, box.height * scale]
    context.imageSmoothingQuality = 'high'
    context.drawImage(surface, box.left, box.top, box.width, box.height, (width - w) / 2, (height - h) / 2, w, h)
    return context.canvas
  }

  async function save(name, canvas) {
    const blob = await canvas.convertToBlob({ type: name.endsWith('webp') ? 'image/webp' : 'image/png', quality: 0.92 })
    return [name, new Uint8Array(await blob.arrayBuffer()).toBase64()]
  }
}
