import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { levelsOf } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'
import { BACK, FRONT, sideFor } from '../lib/body-side.js'
import { View, useBodyPaths } from './BodyMap.jsx'
import { cardAxis, cardCommits } from './SwipeCards.jsx'
import { Segmented } from './ui.jsx'

// The muscle picker's body: one side at a time, drawn as large as the sheet allows, so a finger
// lands on the muscle it meant. Side by side, each figure was about 160 px wide on a phone and the
// small muscles (forearm, neck, adductors, tibialis) were narrower than a fingertip.
//
// Three ways to turn it round, because a swipe alone is not discoverable: a Front | Back control
// above the body (the visible, accessible one), a sideways swipe on the body, and choosing a muscle
// the current side cannot show (from the chips), which turns it by itself. Until the first swipe a
// small animated hand shows the gesture; once the person has swiped it is not shown again.
//
// The gesture reuses the workout cards' rules (SwipeCards: cardAxis, cardCommits): a mostly
// vertical drag stays the page's scroll, a tap stays a tap, and the click a swipe leaves behind is
// swallowed so it never selects a muscle.

const DURATION = 220
const EDGE_RESISTANCE = 0.3

const rtlSide = () => (typeof document !== 'undefined' && document.documentElement.dir === 'rtl' ? -1 : 1)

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
  const [side, setSide] = useState(FRONT)
  const hintSeen = useStore(s => !!s.S.hints?.bodySwipe)
  const update = useStore(s => s.update)

  const port = useRef(null)
  const trackRef = useRef(null)
  const gesture = useRef(null)
  const swallow = useRef({ on: false, tm: null })

  // A muscle chosen from the chips that this side cannot show turns the body round.
  useEffect(() => { if (g && selected) setSide(current => sideFor(g, selected, current)) }, [g, selected])

  const paint = (offset, animate) => {
    const el = trackRef.current
    if (!el) return
    el.style.transition = animate ? `transform ${DURATION}ms ease-out` : 'none'
    el.style.transform = `translateX(calc(${-side * 50 * rtlSide()}% + ${offset}px))`
  }
  // The track settles on the current side whenever it changes; a drag paints over it by hand.
  const placed = useRef(false)
  useLayoutEffect(() => { paint(0, placed.current); placed.current = !!g }, [side, g])

  // A locked sideways swipe keeps the sheet from scrolling on browsers that ignore touch-action.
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
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false, offset: 0, samples: [] }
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
    const now = event.timeStamp || Date.now()
    active.samples.push([now, dx])
    while (active.samples.length > 2 && now - active.samples[0][0] > 100) active.samples.shift()
    // Past either end the body follows the finger only a little, so the edge is felt.
    const toward = dx * rtlSide() < 0 ? BACK : FRONT
    active.offset = toward === side ? dx * EDGE_RESISTANCE : dx
    paint(active.offset, false)
  }

  const finish = (event, cancelled = false) => {
    const active = gesture.current
    gesture.current = null
    if (!active || active.id !== event.pointerId || !active.locked) return
    const dx = Number.isFinite(event.clientX) ? event.clientX - active.x : active.offset
    const dy = Number.isFinite(event.clientY) ? event.clientY - active.y : 0
    const s = active.samples
    const dt = s.length > 1 ? s[s.length - 1][0] - s[0][0] : 0
    const speed = dt > 0 ? (s[s.length - 1][1] - s[0][1]) / dt : 0
    const toward = dx * rtlSide() < 0 ? BACK : FRONT
    if (!cancelled && toward !== side && cardCommits(dx, dy, speed)) {
      setSide(toward)
      if (!hintSeen) update(st => { st.hints = { ...(st.hints || {}), bodySwipe: true } })
    } else paint(0, true)
  }

  const options = [{ value: FRONT, label: t('Front') }, { value: BACK, label: t('Back side') }]

  return <div className="bmp">
    <Segmented className="bmp-seg" options={options} value={side} onChange={setSide} />
    <div ref={port} className={'bmp-port bodymap tappable ' + className} data-side={side === FRONT ? 'front' : 'back'}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)}
      onClickCapture={event => {
        if (!swallow.current.on) return
        swallow.current.on = false
        event.preventDefault()
        event.stopPropagation()
      }}>
      {g ? <div ref={trackRef} className="bmp-track">
        {[g.front, g.back].map((view, i) =>
          <div key={i} className="bmp-page" aria-hidden={i !== side} inert={i !== side}
            aria-label={i === FRONT ? t('Front') : t('Back side')}>
            <View view={view} levels={levels} onMuscle={onMuscle} selected={selected} />
          </div>)}
      </div> : <div className="bm-ph bmp-ph" aria-hidden="true" />}
    </div>
    {g && !hintSeen && <SwipeHint />}
  </div>
}
