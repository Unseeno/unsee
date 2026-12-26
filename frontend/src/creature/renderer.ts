import { FRAGMENT, VERTEX } from './shader.ts'

export interface Pose {
  time: number
  melted: number
  eyelids: number
  hidden: number
  gaze: { x: number; y: number }
}

const UNIFORMS = ['size', 'time', 'melted', 'eyelids', 'hidden', 'gaze'] as const

/**
 * Draws every creature on the page with one WebGL context and copies the result to the canvas of each.
 * Returns undefined when the browser cannot run the shader. The page then keeps the still picture.
 */
export async function createRenderer() {
  const surface = document.createElement('canvas')
  const gl = surface.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' })
  if (!gl) return undefined

  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  await compiled(gl, program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined

  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(program, 'corner')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]))

  /** `sharpness` is the number of drawn pixels per CSS pixel. */
  return function draw(target: HTMLCanvasElement, pose: Pose, sharpness: number): void {
    const width = Math.round(target.clientWidth * sharpness)
    const height = Math.round(target.clientHeight * sharpness)
    if (width === 0 || height === 0) return
    for (const canvas of [surface, target]) {
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
    }
    gl.viewport(0, 0, width, height)
    gl.uniform2f(at.size!, width, height)
    gl.uniform1f(at.time!, pose.time)
    gl.uniform1f(at.melted!, pose.melted)
    gl.uniform1f(at.eyelids!, pose.eyelids)
    gl.uniform1f(at.hidden!, pose.hidden)
    gl.uniform2f(at.gaze!, pose.gaze.x, pose.gaze.y)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    const context = target.getContext('2d')!
    context.clearRect(0, 0, width, height)
    context.drawImage(surface, 0, 0)
  }
}

/** Compiling takes up to a few seconds on some graphics drivers, so wait without blocking the page. */
async function compiled(gl: WebGL2RenderingContext, program: WebGLProgram): Promise<void> {
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  if (!parallel) return
  while (!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}
