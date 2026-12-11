// Draws the solid body (lib/body-mesh.js) with WebGL: no library, one mesh drawn twice (front
// surface at +z with the front drawing on it, back surface at -z with the back drawing, mirrored, as
// seen from behind). It is unlit: the drawing's own colours, as on the flat figure. While the body
// turns, a surface darkens by how far it faces away from the viewer, scaled by how far the body is
// from a rest angle (|sin angle|), so the thickness reads during the turn and the figure facing the
// viewer is the flat drawing exactly.
//
// The turn uses CSS rotateY's sign. Perspective (a camera 4 body heights away) applies to the turn
// only, not to the surface's own bulge, so at rest every point lands where the flat drawing has it.

const VERTEX = `
attribute vec3 aPos;
attribute vec2 aSlope;
uniform float uAngle, uSide, uAspect, uDist;
uniform vec2 uHalf;
varying vec2 vUv;
varying vec3 vNormal;
varying float vFront;
void main() {
  vec3 p = vec3(aPos.xy, aPos.z * uSide);
  vec3 n = vec3(-aSlope * uSide * uSide, uSide);
  vFront = abs(n.z) / length(n);
  float c = cos(uAngle), s = sin(uAngle);
  vec3 q = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  vNormal = vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
  float u = aPos.x / uAspect + 0.5;
  vUv = vec2(uSide > 0.0 ? u : 1.0 - u, 0.5 - aPos.y);
  // The depth the turn alone gives (q.z less the bulge's own share), so k is exactly 1 at rest.
  float k = uDist / (uDist + p.x * s);
  gl_Position = vec4(q.x * k / uHalf.x, q.y * k / uHalf.y, -q.z / uDist, 1.0);
}`

// A cell just outside the drawn outline, or a gap in it, takes the body's plain colour (`uSkin`).
// Where the surface is steep (the side walls, vFront low) the drawing is stretched across it, so
// there it takes the drawing without its hairlines (uFill): one muscle colour per wall, not streaks.
const FRAGMENT = `
precision mediump float;
uniform sampler2D uTex, uFill;
uniform vec3 uSkin;
uniform float uTurn;
varying vec2 vUv;
varying vec3 vNormal;
varying float vFront;
void main() {
  vec4 lined = texture2D(uTex, vUv);
  vec4 plain = texture2D(uFill, vUv);
  vec4 t = mix(plain, lined, smoothstep(0.35, 0.6, vFront));
  vec3 base = t.a > 0.35 ? t.rgb : uSkin;
  float facing = max(normalize(vNormal).z, 0.0);
  gl_FragColor = vec4(base * (1.0 - uTurn * (1.0 - facing)), 1.0);
}`

// How dark a surface seen edge-on gets at a quarter turn: enough to separate the side walls from
// the front, light enough that the muscles' shade steps still read on them.
const TURN_SHADE = 0.5
/** How far the canvas reaches past the drawing's box, so a turning hand or shoulder is not cut. */
export const MARGIN = { x: 1.16, y: 1.04 }
const DIST = 4

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader')
  return shader
}

/** A renderer on `canvas`, or null where WebGL is not available (the caller shows the flat drawing). */
export function createBodyGL(canvas) {
  let gl = null
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false })
  } catch { gl = null }
  if (!gl || gl.isContextLost()) return null
  let program
  try {
    program = gl.createProgram()
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  } catch { return null }
  const uint32 = !!gl.getExtension('OES_element_index_uint')
  const at = name => gl.getUniformLocation(program, name)
  const u = {
    angle: at('uAngle'), side: at('uSide'), aspect: at('uAspect'), dist: at('uDist'), half: at('uHalf'),
    tex: at('uTex'), fill: at('uFill'), skin: at('uSkin'), turn: at('uTurn'),
  }
  const aPos = gl.getAttribLocation(program, 'aPos')
  const aSlope = gl.getAttribLocation(program, 'aSlope')
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  // Per side: the drawing as seen, and the same without its hairlines (for the side walls).
  const textures = [[gl.createTexture(), gl.createTexture()], [gl.createTexture(), gl.createTexture()]]
  let mesh = null
  let aspect = 0.57
  let skin = [0.3, 0.3, 0.3]
  let ready = [false, false]

  return {
    setMesh(next, nextAspect) {
      if (next.indices instanceof Uint32Array && !uint32) return false
      mesh = next
      aspect = nextAspect
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bufferData(gl.ARRAY_BUFFER, next.vertices, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, next.indices, gl.STATIC_DRAW)
      return true
    },
    /** `side` 0 front, 1 back; `image` a canvas holding that side's drawing; `plain` 1 for the copy without hairlines. */
    setTexture(side, image, plain = 0) {
      gl.bindTexture(gl.TEXTURE_2D, textures[side][plain])
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      if (!plain) ready[side] = true
    },
    setSkin(rgb) { skin = rgb },
    get ready() { return !!mesh && ready[0] && ready[1] },
    /** Draws the body turned by `degrees` (CSS rotateY's sign). */
    draw(degrees) {
      const { width, height } = canvas
      gl.viewport(0, 0, width, height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      if (!mesh || !ready[0] || !ready[1]) return
      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(gl.LEQUAL)
      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.enableVertexAttribArray(aPos)
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 20, 0)
      gl.enableVertexAttribArray(aSlope)
      gl.vertexAttribPointer(aSlope, 2, gl.FLOAT, false, 20, 12)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.uniform1f(u.angle, degrees * Math.PI / 180)
      gl.uniform1f(u.aspect, aspect)
      gl.uniform1f(u.dist, DIST)
      gl.uniform2f(u.half, aspect / 2 * MARGIN.x, 0.5 * MARGIN.y)
      gl.uniform3fv(u.skin, skin)
      gl.uniform1f(u.turn, TURN_SHADE * Math.abs(Math.sin(degrees * Math.PI / 180)))
      gl.uniform1i(u.tex, 0)
      gl.uniform1i(u.fill, 1)
      const type = mesh.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
      for (const side of [0, 1]) {
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, textures[side][0])
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, textures[side][1])
        gl.uniform1f(u.side, side === 0 ? 1 : -1)
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, type, 0)
      }
    },
    dispose() {
      gl.deleteBuffer(vbo)
      gl.deleteBuffer(ibo)
      textures.flat().forEach(tex => gl.deleteTexture(tex))
      gl.deleteProgram(program)
      // The context itself is left to the browser: losing it by hand broke a remount on the same
      // canvas (React's development double mount), which then got the lost context back.
    },
  }
}

/**
 * A canvas `width` x `height` px holding `svg` as it is styled on the page: each path's computed
 * fill and stroke are written onto a copy, since a drawing rasterised as an image does not see the
 * page's stylesheet (the shade steps, the fatigue and strength colours, the theme). Without
 * `strokes`, the hairlines between muscles are left out (for padEdges' source).
 */
export function rasterise(svg, width, height, { strokes = true } = {}) {
  const copy = svg.cloneNode(true)
  const from = svg.querySelectorAll('path')
  const to = copy.querySelectorAll('path')
  from.forEach((path, i) => {
    const style = getComputedStyle(path)
    to[i].setAttribute('style', `fill:${style.fill};stroke:${strokes ? style.stroke : 'none'};stroke-width:${style.strokeWidth};stroke-linejoin:round`)
  })
  copy.querySelectorAll('title').forEach(node => node.remove())
  copy.setAttribute('width', width)
  copy.setAttribute('height', height)
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.removeAttribute('class')
  const source = new XMLSerializer().serializeToString(copy)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d').drawImage(image, 0, 0, width, height)
      resolve(canvas)
    }
    image.onerror = reject
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source)
  })
}

/** The outline of a drawing on a `gw` x `gh` grid: 1 where the canvas is drawn on. */
export function maskOf(canvas, gw, gh) {
  const small = document.createElement('canvas')
  small.width = gw
  small.height = gh
  const ctx = small.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(canvas, 0, 0, gw, gh)
  const { data } = ctx.getImageData(0, 0, gw, gh)
  const mask = new Uint8Array(gw * gh)
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 90 ? 1 : 0
  return mask
}

/** A CSS colour as [r, g, b] in 0..1. */
export function rgbOf(color) {
  const m = /rgba?\(([^)]+)\)/.exec(color || '')
  if (!m) return [0.3, 0.3, 0.3]
  return m[1].split(/[ ,/]+/).slice(0, 3).map(v => Number(v) / 255)
}

/**
 * A copy of a drawing whose colours run on a few px past its outline. The solid's side walls are
 * where the surface drops from the outline to the middle plane, and they take their colour from
 * the drawing at and just past the outline: without this they showed the empty background there,
 * in steps. The outline used for the shape is taken from the drawing before this.
 */
export function padEdges(canvas, fills, reach = 10) {
  const out = document.createElement('canvas')
  out.width = canvas.width
  out.height = canvas.height
  const ctx = out.getContext('2d')
  // The colours spread from the muscles' fills (`fills`: the drawing without its hairlines), so
  // the walls take a muscle's colour and not the card-coloured hairline round the outline.
  for (let r = reach; r >= 1; r = r > 1 ? Math.floor(r / 1.5) : 0) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      ctx.drawImage(fills, dx * r, dy * r)
    }
  }
  ctx.drawImage(fills, 0, 0)
  ctx.drawImage(canvas, 0, 0)
  return out
}
