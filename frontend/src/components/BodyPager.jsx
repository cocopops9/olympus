import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { levelsOf } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'
import { BACK, BODY_DEPTH, FRONT, angleForSide, bodyLight, bodyStrips, dragDegrees, restAngle, sideFor, sideOfAngle, turnHintDue, withBodyTurned, withTurnHintShown } from '../lib/body-side.js'
import { View, useBodyPaths } from './BodyMap.jsx'
import { cardAxis } from './SwipeCards.jsx'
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
// So the turn reads as a body turning on the spot and not a card flipping, the body has volume:
// each side is cut into vertical strips laid round half an ellipse (lib/body-side.js: bodyStrips),
// so seen from the side it is about 0.4 as deep as it is wide instead of a sheet going edge-on,
// and each strip is lit by how it faces one light from the upper left (bodyLight), so the shading
// moves across the body as it turns. Facing the viewer the strips line up with the flat drawing,
// so the figure at rest and where a finger lands are as before. One flat drawing per side stays
// underneath, invisible and untouchable, for the keyboard and screen readers (the strips are
// aria-hidden copies). It stands on a lit turntable ring that turns with it, and draws back a
// little as it turns side-on. (An extruded silhouette was tried before this and read as
// cardboard: thickness without curvature.)
//
// The same body stands in Stats > Muscles > Muscle balance (views/Stats.jsx), shaded by sets,
// fatigue or strength through `load` and `thresholds` exactly as BodyMap is.
//
// The first few times the picker opens (lib/body-side.js: turnHintDue) a translucent fingertip
// slides across the body and the body turns a little with it, twice, then both fade. It takes no
// taps, steps aside the moment the person drags, and stops for good once they turn the body by hand.

const SETTLE = 'transform 560ms cubic-bezier(.3,1.25,.5,1)'
const STRIPS = bodyStrips()

// One side of the body: the accessible flat drawing (it sets the size) and the strips round it.
function Side({ view, levels, onMuscle, selected, back }) {
  const shared = { view, levels, onMuscle, selected }
  return <>
    <View {...shared} className="bmp-flat" />
    {STRIPS.map((strip, k) =>
      <div key={k} className="bmp-strip" aria-hidden="true" data-facing={strip.angle + (back ? 180 : 0)}
        style={{
          left: `calc(var(--fw) * ${strip.left} - 0.5px)`,
          '--sl': strip.left,
          width: `calc(var(--fw) * ${strip.width} + 1px)`,
          transform: `translateZ(calc(var(--fw) * ${strip.z.toFixed(5)})) rotateY(${strip.angle.toFixed(3)}deg) scaleX(${strip.stretch.toFixed(5)})`,
        }}>
        <View {...shared} decor className="bmp-slice" />
      </div>)}
  </>
}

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

  const paint = (deg, animate) => {
    const transition = animate ? SETTLE : 'none'
    const el = turnRef.current
    if (el) {
      el.style.transition = transition
      // How edge-on the body is (0 facing, 1 side-on): it draws back a little and dims mid-turn.
      const edge = Math.abs(Math.sin(deg * Math.PI / 180))
      el.style.transform = `rotateY(${deg}deg) scale(${(1 - edge * 0.08).toFixed(3)})`
      // Each strip is lit by where it faces once the body has turned by `deg`, relative to how it is
      // lit facing the viewer: at rest every strip is at 1, so the drawing shows no bands, and the
      // shading only comes in as the body turns. It only darkens: brightened, the pale muscles of
      // the light theme went white against the card. Turned to the back, the back strips face the
      // viewer and are at 1 too (`rest` is the side's own facing angle, 0 or 180).
      const rest = Math.round(deg / 180) * 180
      for (const strip of el.querySelectorAll('.bmp-strip')) {
        const facing = Number(strip.dataset.facing)
        strip.style.transition = animate ? 'filter 560ms ease-out' : 'none'
        strip.style.filter = `brightness(${Math.min(1, bodyLight(facing + deg) / bodyLight(facing + rest)).toFixed(3)})`
      }
    }
    const ring = ringRef.current
    if (ring) {
      ring.style.transition = transition
      ring.style.transform = `translateX(-50%) rotateX(76deg) rotateZ(${-deg}deg)`
    }
  }
  // The body settles on its rest angle whenever that changes; a drag paints over it by hand.
  // The strips are laid out in px of the drawing's width (--fw), measured from the flat drawing, and
  // the body turns round the middle of its depth (--bd), not round its front.
  const stageRef = useRef(null)
  useLayoutEffect(() => {
    const stage = stageRef.current
    const flat = stage?.querySelector('.bmp-flat')
    if (!flat) return
    const measure = () => {
      const width = flat.getBoundingClientRect().width
      stage.style.setProperty('--fw', width + 'px')
      stage.style.setProperty('--bd', (width * BODY_DEPTH).toFixed(2) + 'px')
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(flat)
    return () => observer.disconnect()
  }, [g])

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
      {g ? <div ref={stageRef} className={'bmp-stage' + (hint ? ' demo' : '')}>
        <div ref={ringRef} className="bmp-ring" aria-hidden="true" />
        <div className="bmp-demo">
          <div ref={turnRef} className="bmp-turn">
            {[g.front, g.back].map((view, i) =>
              <div key={i} className={'bmp-face' + (i === BACK ? ' back' : '')} aria-hidden={i !== side} inert={i !== side}
                aria-label={i === FRONT ? t('Front') : t('Back side')}>
                <Side view={view} levels={levels} onMuscle={onMuscle} selected={selected} back={i === BACK} />
              </div>)}
          </div>
        </div>
        {hint && <FingerHint />}
      </div> : <div className="bm-ph bmp-ph" aria-hidden="true" />}
    </div>
  </div>
}
