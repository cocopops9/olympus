import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { levelsOf } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'
import { BACK, FRONT, angleForSide, atRest, dragDegrees, restAngle, sideFor, sideOfAngle, turnHintDue, withBodyTurned, withTurnHintShown } from '../lib/body-side.js'
import { View, useBodyPaths } from './BodyMap.jsx'
import { cardAxis } from './SwipeCards.jsx'
import { MARGIN, createBodyGL, maskOf, padEdges, rasterise, rgbOf } from './body-gl.js'
import { buildBodyMesh, gridRows } from '../lib/body-mesh.js'
import { Segmented } from './ui.jsx'

// The muscle picker's body: one side at a time, drawn as large as the sheet allows, so a finger
// lands on the muscle it meant. Side by side, each figure was about 160 px wide on a phone and the
// small muscles (forearm, neck, adductors, tibialis) were narrower than a fingertip.
//
// Turning it round is direct manipulation: dragging sideways turns the body in 3D under the finger
// (lib/body-side.js: a cylinder about as wide as the torso, so the point you hold stays roughly
// under your finger), and letting go settles it on the nearest side, or the next one after a
// flick, with a slight overshoot like a turntable coming to rest. A Front | Back control above it
// (the visible, accessible way) and choosing a muscle the current side cannot show turn it the
// same way.
//
// At rest the body is the original flat drawing, seen and tapped as it is. While it turns, a solid
// takes its place (lib/body-mesh.js: the drawing's outline inflated into rounded limbs, torso and
// head with real side walls, drawn with WebGL in components/body-gl.js) wearing the same drawing,
// unlit: facing the viewer it is the flat drawing pixel for pixel, and only the surfaces turning
// away darken, in proportion to how far the body has turned, so the thickness shows without
// restyling the figure. (The person asked for the original look with volume: a lit, glossy solid
// read as a different, fancier drawing; strips on ellipses read as two shells; an extruded
// silhouette as cardboard.) Back at rest the flat drawing returns, so taps, the keyboard and the
// screen reader always act on what is on screen. Where WebGL is missing, the flat drawing turns
// as a flat figure. It stands on a lit turntable ring that turns with it.
//
// The same body stands in Stats > Muscles > Muscle balance (views/Stats.jsx), shaded by sets,
// fatigue or strength through `load` and `thresholds` exactly as BodyMap is.
//
// The first few times the picker opens (lib/body-side.js: turnHintDue) a translucent fingertip
// slides across the body and the body turns a little with it, twice, then both fade. It takes no
// taps, steps aside the moment the person drags, and stops for good once they turn the body by hand.

const SETTLE = 'transform 560ms cubic-bezier(.3,1.25,.5,1)'
// The settle's curve (SETTLE's cubic-bezier) for the solid, which turns in JS: x -> y on [0, 1].
function settleCurve(x) {
  const [x1, y1, x2, y2] = [0.3, 1.25, 0.5, 1]
  const at = (t, p1, p2) => 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3
  let lo = 0, hi = 1
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (at(mid, x1, x2) < x) lo = mid; else hi = mid }
  return at((lo + hi) / 2, y1, y2)
}
const SETTLE_MS = 560

// The hint's turn (the CSS bmp-peek keyframes, for the solid): degrees at `ms` into one 2.6 s play.
function peekAt(ms) {
  const keys = [[0, 0], [0.12, 0], [0.62, -42], [0.88, 4], [1, 0]]
  const x = Math.min(1, Math.max(0, ms / 2600))
  for (let i = 1; i < keys.length; i++) {
    const [x0, y0] = keys[i - 1], [x1, y1] = keys[i]
    if (x <= x1) { const f = (x - x0) / (x1 - x0 || 1); const e = f * f * (3 - 2 * f); return y0 + (y1 - y0) * e }
  }
  return 0
}

// Columns of the solid's grid (lib/body-mesh.js): about 1.6 px per cell on a 300 px wide figure, fine
// enough that the outline does not show its cells. The surface's height is set in cells, so its
// roundness grows with the square root of the cells per unit to keep the same shape at any grid.
const GRID = 180
// 3.0 at 110 columns: the chest about 0.6 as deep as it is wide, a leg about as deep as wide.
const ROUNDNESS = 3.0 * Math.sqrt(GRID / 110)

function FingerHint() {
  return <div className="bmp-finger" aria-hidden="true">
    <div className="bmp-tip">
      <span className="bmp-touch" />
      <svg className="bmp-hand" viewBox="0 0 24 24">
        <path d="M10.5 13V4.8a1.5 1.5 0 0 1 3 0V11M13.5 10.6a1.5 1.5 0 0 1 3 0v1.6M16.5 11.4a1.5 1.5 0 0 1 3 0v3.1c0 3.6-2.6 6.5-6.2 6.5h-.8c-2 0-3.4-.8-4.6-2.3L5 15.2a1.6 1.6 0 0 1 2.4-2l3.1 2.3" />
      </svg>
    </div>
    <span className="bmp-cap">{t('Swipe to turn the body')}</span>
  </div>
}

export default function BodyPager({ load = {}, thresholds, body = 'male', selected, onMuscle, className = '' }) {
  const paths = useBodyPaths()
  const g = paths && (paths[body] || paths.male)
  const levels = levelsOf(load, thresholds)
  // The angle the body rests at; the side shown follows from it (even half-turns: front).
  const [angle, setAngle] = useState(0)
  const side = sideOfAngle(angle)
  const hints = useStore(s => s.S.hints)
  const update = useStore(s => s.update)
  // Decided once per open: the hint plays now or not, whatever the count becomes while it does.
  const [hint, setHint] = useState(() => turnHintDue(hints))
  const counted = useRef(false)

  const port = useRef(null)
  const turnRef = useRef(null)
  const ringRef = useRef(null)
  const gesture = useRef(null)
  const swallow = useRef({ on: false, tm: null })

  useEffect(() => {
    if (!hint || !g || counted.current) return
    counted.current = true
    update(st => { st.hints = withTurnHintShown(st.hints) })
  }, [hint, g])

  const turnTo = to => { setHint(false); setAngle(from => angleForSide(from, to)) }
  // A muscle chosen from the chips that this side cannot show turns the body round.
  useEffect(() => { if (g && selected) setAngle(from => angleForSide(from, sideFor(g, selected, sideOfAngle(from)))) }, [g, selected])

  // The solid: its renderer (null until made, false where WebGL is missing), the angle it is drawn
  // at, and the turn in progress (a settle or the hint), both animated here rather than by CSS.
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const srcRef = useRef(null)
  const glRef = useRef(null)
  const shown = useRef(0)                          // the angle the solid is drawn at
  const motion = useRef({ frame: 0 })
  const [solid, setSolid] = useState(false)        // the solid is drawn (else the flat drawing shows)
  const theme = useStore(s => s.S.theme)
  const accent = useStore(s => s.S.accent)

  // The solid shows only while the body is off a rest angle; at rest the flat drawing is the body.
  const draw = deg => {
    shown.current = deg
    const r = glRef.current
    if (r && r.ready) r.draw(deg)
    // An attribute React does not render, so a re-render mid-turn does not clear it.
    stageRef.current?.toggleAttribute('data-turning', !atRest(deg))
  }
  const stopMotion = () => { cancelAnimationFrame(motion.current.frame); motion.current = { frame: 0 } }
  const animateTo = (to, ms = SETTLE_MS, curve = settleCurve) => {
    stopMotion()
    const from = shown.current
    const start = performance.now()
    const step = now => {
      const x = Math.min(1, (now - start) / ms)
      draw(from + (to - from) * curve(x))
      if (x < 1) motion.current.frame = requestAnimationFrame(step)
    }
    motion.current.frame = requestAnimationFrame(step)
  }

  const paint = (deg, animate) => {
    const transition = animate ? SETTLE : 'none'
    // The flat drawing turns by CSS: it is what shows without WebGL, and what takes the taps.
    const el = turnRef.current
    if (el) {
      el.style.transition = transition
      el.style.transform = `rotateY(${deg}deg)`
    }
    const ring = ringRef.current
    if (ring) {
      ring.style.transition = transition
      ring.style.transform = `translateX(-50%) rotateX(76deg) rotateZ(${-deg}deg)`
    }
    if (animate) animateTo(deg)
    else { stopMotion(); draw(deg) }
  }

  // The renderer, once per figure; without WebGL it stays false and the flat drawing shows.
  useEffect(() => {
    if (!g || !canvasRef.current) return
    const renderer = createBodyGL(canvasRef.current)
    glRef.current = renderer || false
    return () => { stopMotion(); renderer?.dispose(); glRef.current = null; meshFor.current = null; setSolid(false) }
  }, [g])

  // The canvas covers the flat drawing's box and a margin round it, at the screen's resolution;
  // the drawings are rasterised at the drawing's own size, so the texture is sharp at rest.
  const [box, setBox] = useState(null)
  useLayoutEffect(() => {
    const stage = stageRef.current
    const flat = stage?.querySelector('.bmp-flat')
    if (!flat) return
    const measure = () => {
      const r = flat.getBoundingClientRect(), s = stage.getBoundingClientRect()
      if (!r.width || !r.height) return
      const next = { width: r.width, height: r.height, left: r.left - s.left, top: r.top - s.top }
      setBox(old => (old && ['width', 'height', 'left', 'top'].every(k => Math.abs(old[k] - next[k]) < 0.5) ? old : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(flat)
    return () => observer.disconnect()
  }, [g])

  // The drawings on the solid, again whenever what they show changes: shading, selection, colours.
  const meshFor = useRef(null)
  const look = JSON.stringify(levels) + '|' + selected + '|' + className + '|' + theme + '|' + accent
  useEffect(() => {
    const renderer = glRef.current
    const canvas = canvasRef.current
    if (!renderer || !box || !srcRef.current || !canvas) return
    let alive = true
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    canvas.width = Math.round(box.width * MARGIN.x * dpr)
    canvas.height = Math.round(box.height * MARGIN.y * dpr)
    const scale = Math.min(dpr, 2048 / box.height)
    const tw = Math.round(box.width * scale), th = Math.round(box.height * scale)
    const [front, back] = srcRef.current.querySelectorAll('svg')
    const sil = srcRef.current.querySelector('.bm-sil')
    Promise.all([rasterise(front, tw, th), rasterise(back, tw, th),
      rasterise(front, tw, th, { strokes: false }), rasterise(back, tw, th, { strokes: false })]).then(([f, b, ff, bf]) => {
      if (!alive) return
      if (meshFor.current !== g) {
        const aspect = box.width / box.height
        const rows = gridRows(GRID, aspect)
        if (!renderer.setMesh(buildBodyMesh(maskOf(f, GRID, rows), GRID, rows, aspect, { roundness: ROUNDNESS }), aspect)) return
        meshFor.current = g
      }
      const reach = Math.round(6 * scale)
      renderer.setTexture(0, padEdges(f, ff, reach))
      renderer.setTexture(1, padEdges(b, bf, reach))
      renderer.setTexture(0, padEdges(ff, ff, reach), 1)
      renderer.setTexture(1, padEdges(bf, bf, reach), 1)
      if (sil) renderer.setSkin(rgbOf(getComputedStyle(sil).fill))
      setSolid(true)
      draw(shown.current)
    }).catch(() => {})       // the drawing did not rasterise: the flat drawing stays
    return () => { alive = false }
  }, [g, box, look])

  // The hint's turn, for the solid: twice from 0.6 s, as the CSS one does for the flat drawing.
  useEffect(() => {
    if (!hint || !solid) return
    const start = performance.now() + 600
    let frame = 0
    const step = now => {
      const t = now - start
      if (t > 5200) { draw(angle); return }
      draw(angle + (t > 0 ? peekAt(t % 2600) : 0))
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => { cancelAnimationFrame(frame); draw(shown.current) }
  }, [hint, solid])

  // The body settles on its rest angle whenever that changes; a drag paints over it by hand.
  const placed = useRef(false)
  useLayoutEffect(() => { paint(angle, placed.current); placed.current = !!g }, [angle, g])

  // A locked sideways drag keeps the sheet from scrolling on browsers that ignore touch-action.
  useEffect(() => {
    const el = port.current
    if (!el) return
    const onTouchMove = e => { if (gesture.current?.locked && e.cancelable) e.preventDefault() }
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      el.removeEventListener('touchmove', onTouchMove)
      clearTimeout(swallow.current.tm)
    }
  }, [g])

  const onPointerDown = event => {
    swallow.current.on = false
    if (event.pointerType && event.pointerType !== 'touch' && event.pointerType !== 'pen') return
    const width = port.current?.getBoundingClientRect().width || 300
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false, deg: angle, width, samples: [] }
  }

  const onPointerMove = event => {
    const active = gesture.current
    if (!active || active.id !== event.pointerId) return
    const dx = event.clientX - active.x
    const dy = event.clientY - active.y
    if (!active.locked) {
      const axis = cardAxis(dx, dy)
      if (!axis) return
      if (axis === 'y') { gesture.current = null; return }
      active.locked = true
      setHint(false)                            // the person is doing it: the demonstration steps aside
      try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* the drag still tracks */ }
      clearTimeout(swallow.current.tm)
      swallow.current.on = true
      swallow.current.tm = setTimeout(() => { swallow.current.on = false }, 600)
    }
    active.deg = angle + dragDegrees(dx, active.width)
    const now = event.timeStamp || Date.now()
    active.samples.push([now, active.deg])
    while (active.samples.length > 2 && now - active.samples[0][0] > 100) active.samples.shift()
    paint(active.deg, false)
  }

  const finish = (event, cancelled = false) => {
    const active = gesture.current
    gesture.current = null
    if (!active || active.id !== event.pointerId || !active.locked) return
    if (cancelled) { paint(angle, true); return }
    const s = active.samples
    const dt = s.length > 1 ? s[s.length - 1][0] - s[0][0] : 0
    const speed = dt > 0 ? (s[s.length - 1][1] - s[0][1]) / dt : 0
    const rest = restAngle(active.deg, speed)
    if (rest === angle) { paint(angle, true); return }
    setAngle(rest)
    if (!hints?.bodyTurned) update(st => { st.hints = withBodyTurned(st.hints) })
  }

  const options = [{ value: FRONT, label: t('Front') }, { value: BACK, label: t('Back side') }]

  return <div className="bmp">
    <Segmented className="bmp-seg" options={options} value={side} onChange={turnTo} />
    {/* data-swipe-ignore: on Stats the body sits inside a card that pages weeks with a sideways
        swipe (lib/use-swipe-nav.js); a drag on the body turns the body and pages nothing. */}
    <div ref={port} className={'bmp-port bodymap tappable ' + className} data-side={side === FRONT ? 'front' : 'back'} data-swipe-ignore
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)}
      onClickCapture={event => {
        if (!swallow.current.on) return
        swallow.current.on = false
        event.preventDefault()
        event.stopPropagation()
      }}>
      {g ? <div ref={stageRef} className={'bmp-stage' + (hint ? ' demo' : '') + (solid ? ' solid' : '')}>
        <div ref={ringRef} className="bmp-ring" aria-hidden="true" />
        <canvas ref={canvasRef} className="bmp-gl" aria-hidden="true"
          style={box ? {
            width: box.width * MARGIN.x, height: box.height * MARGIN.y,
            left: box.left - box.width * (MARGIN.x - 1) / 2, top: box.top - box.height * (MARGIN.y - 1) / 2,
          } : undefined} />
        {/* The drawings the solid wears, styled by the page (shade steps, fatigue and strength
            colours, theme) and copied from here; never seen. */}
        <div ref={srcRef} className="bmp-src" aria-hidden="true">
          <View view={g.front} levels={levels} selected={selected} decor />
          <View view={g.back} levels={levels} selected={selected} decor />
        </div>
        <div className="bmp-demo">
          <div ref={turnRef} className="bmp-turn">
            {[g.front, g.back].map((view, i) =>
              <div key={i} className={'bmp-face' + (i === BACK ? ' back' : '')} aria-hidden={i !== side} inert={i !== side}
                aria-label={i === FRONT ? t('Front') : t('Back side')}>
                <View view={view} levels={levels} onMuscle={onMuscle} selected={selected} className="bmp-flat" />
              </div>)}
          </div>
        </div>
        {hint && <FingerHint />}
      </div> : <div className="bm-ph bmp-ph" aria-hidden="true" />}
    </div>
  </div>
}
