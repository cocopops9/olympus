import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { levelsOf } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'
import { BACK, FRONT, angleForSide, dragDegrees, restAngle, sideFor, sideOfAngle } from '../lib/body-side.js'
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
// flick. It can go on round as far as you drag. A Front | Back control above it (the visible,
// accessible way) and choosing a muscle the current side cannot show both turn it the same way.
// Until the first turn by hand the body peeks round once and a small hand shows the gesture.
//
// The gesture reuses the workout cards' axis rule (SwipeCards: cardAxis): a mostly vertical drag
// stays the page's scroll, a tap stays a tap, and the click a turn leaves behind is swallowed so it
// never selects a muscle.

const SETTLE = 'transform 460ms cubic-bezier(.2,.8,.2,1)'

function SwipeHint() {
  return <div className="bmp-hint" aria-hidden="true">
    <svg className="bmp-hand" viewBox="0 0 24 24">
      <path d="M10.5 13V4.8a1.5 1.5 0 0 1 3 0V11M13.5 10.6a1.5 1.5 0 0 1 3 0v1.6M16.5 11.4a1.5 1.5 0 0 1 3 0v3.1c0 3.6-2.6 6.5-6.2 6.5h-.8c-2 0-3.4-.8-4.6-2.3L5 15.2a1.6 1.6 0 0 1 2.4-2l3.1 2.3" />
    </svg>
    <span>{t('Swipe to turn the body')}</span>
  </div>
}

export default function BodyPager({ load = {}, body = 'male', selected, onMuscle, className = '' }) {
  const paths = useBodyPaths()
  const g = paths && (paths[body] || paths.male)
  const levels = levelsOf(load)
  // The angle the body rests at; the side shown follows from it (even half-turns: front).
  const [angle, setAngle] = useState(0)
  const side = sideOfAngle(angle)
  const hintSeen = useStore(s => !!s.S.hints?.bodySwipe)
  const update = useStore(s => s.update)

  const port = useRef(null)
  const turnRef = useRef(null)
  const gesture = useRef(null)
  const swallow = useRef({ on: false, tm: null })

  const turnTo = to => setAngle(from => angleForSide(from, to))
  // A muscle chosen from the chips that this side cannot show turns the body round.
  useEffect(() => { if (g && selected) setAngle(from => angleForSide(from, sideFor(g, selected, sideOfAngle(from)))) }, [g, selected])

  const paint = (deg, animate) => {
    const el = turnRef.current
    if (!el) return
    el.style.transition = animate ? SETTLE : 'none'
    el.style.transform = `rotateY(${deg}deg)`
    // How edge-on the body is (0 facing, 1 side-on): dims it a little mid-turn, like a turn away from the light.
    el.style.setProperty('--edge', Math.abs(Math.sin(deg * Math.PI / 180)).toFixed(3))
  }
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
    if (!hintSeen) update(st => { st.hints = { ...(st.hints || {}), bodySwipe: true } })
  }

  const options = [{ value: FRONT, label: t('Front') }, { value: BACK, label: t('Back side') }]

  return <div className="bmp">
    <Segmented className="bmp-seg" options={options} value={side} onChange={turnTo} />
    <div ref={port} className={'bmp-port bodymap tappable ' + className} data-side={side === FRONT ? 'front' : 'back'}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)}
      onClickCapture={event => {
        if (!swallow.current.on) return
        swallow.current.on = false
        event.preventDefault()
        event.stopPropagation()
      }}>
      {g ? <div className={'bmp-stage' + (hintSeen ? '' : ' peek')}>
        <div ref={turnRef} className="bmp-turn">
          {[g.front, g.back].map((view, i) =>
            <div key={i} className={'bmp-face' + (i === BACK ? ' back' : '')} aria-hidden={i !== side} inert={i !== side}
              aria-label={i === FRONT ? t('Front') : t('Back side')}>
              <View view={view} levels={levels} onMuscle={onMuscle} selected={selected} />
            </div>)}
        </div>
        <div className="bmp-floor" aria-hidden="true" />
      </div> : <div className="bm-ph bmp-ph" aria-hidden="true" />}
    </div>
    {g && !hintSeen && <SwipeHint />}
  </div>
}
