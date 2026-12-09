import { useEffect, useId, useState } from 'react'
import { MUSCLES, INERT, MUSCLE_NAME, levelsOf } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'

// Front and back views of a body, each muscle shaded by how hard it was worked.
//
// The five shade steps are the same ones the activity heatmap uses (.hm-c.l0…l4), so
// "more accent = more training" means one thing everywhere in the app rather than two.
//
// The geometry is ~90 KB and only some screens show a map, so it is fetched on first
// render instead of riding along in the main bundle. Until it lands the component
// renders nothing but keeps its height, so nothing below it jumps on arrival.

let CACHE = null                                  // shared across every mounted map
let PENDING = null

export function useBodyPaths() {
  const [paths, setPaths] = useState(CACHE)
  useEffect(() => {
    if (CACHE) return
    let alive = true
    PENDING = PENDING || import('../lib/body-paths.js').then(m => (CACHE = m.default))
    PENDING.then(p => { if (alive) setPaths(p) }).catch(() => {})
    return () => { alive = false }
  }, [])
  return paths
}

// Relief: every muscle is drawn a second time on top with a radial gradient fitted to its own
// bounding box (objectBoundingBox), lit from the upper left and falling into shadow at the far
// edge, so each one reads as a rounded mass rather than a flat cut-out. The gradient carries only
// white and black at low opacity, so the shade steps underneath (and the fatigue and strength
// colours) keep their hue; the layer takes no pointer events, so taps still reach the muscle.
// Lighting the whole figure as one shape was the other option, and was rejected for the reason the
// turntable comment in BodyPager.jsx gives: a single extruded silhouette reads as cardboard.
const RELIEF_STOPS = [
  [0, '#fff', 0.34],
  [0.3, '#fff', 0.08],
  [0.58, '#000', 0],
  [1, '#000', 0.42],
]

function Relief({ id }) {
  return <radialGradient id={id} cx="0.4" cy="0.32" r="0.78" fx="0.3" fy="0.2">
    {RELIEF_STOPS.map(([offset, color, opacity]) =>
      <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />)}
  </radialGradient>
}

// `decor`: a copy drawn only to be seen and tapped (the turning body's strips, BodyPager.jsx): its
// muscles still take a tap, but it is hidden from assistive technology and the keyboard, which use
// the one accessible drawing beside it. `className` is added to the svg's own.
export function View({ view, levels, onMuscle, selected, decor = false, className = '' }) {
  // One gradient per drawing; React's ids carry characters url(#…) does not always accept.
  const relief = 'bm-relief' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const activate = (event, slug) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (event.key === ' ') event.preventDefault()
    onMuscle(slug)
  }
  const drawn = [...INERT, ...MUSCLES]
  return (
    <svg className={'bm-v' + (className ? ' ' + className : '')} viewBox={view.vb}
      role={decor ? undefined : onMuscle ? 'group' : 'img'} aria-hidden={decor || undefined}>
      <defs><Relief id={relief} /></defs>
      {INERT.map(slug => (view.p[slug] || []).map((d, i) =>
        <path key={slug + i} className="bm-sil" d={d} />))}
      {MUSCLES.map(slug => (view.p[slug] || []).map((d, i) =>
        <path
          key={slug + i}
          className={'bm-m l' + (levels[slug] || 0) + (selected === slug ? ' sel' : '')}
          d={d}
          onClick={onMuscle ? () => onMuscle(slug) : undefined}
          onKeyDown={onMuscle && !decor ? event => activate(event, slug) : undefined}
          role={onMuscle && !decor ? 'button' : undefined}
          tabIndex={onMuscle && !decor ? 0 : undefined}
          aria-label={onMuscle && !decor ? t(MUSCLE_NAME[slug]) : undefined}
          aria-pressed={onMuscle && !decor ? selected === slug : undefined}
        >
          {!decor && <title>{t(MUSCLE_NAME[slug])}</title>}
        </path>))}
      <g className="bm-relief" fill={`url(#${relief})`} aria-hidden="true">
        {drawn.map(slug => (view.p[slug] || []).map((d, i) => <path key={slug + i} d={d} />))}
      </g>
    </svg>
  )
}

/**
 * <BodyMap load={{ chest: 12, … }} body="male" />
 * `load` is effective sets per muscle (see lib/muscles.js); shading is relative to
 * the hardest-worked muscle in that same load, so it always reads as a balance. Pass ordered
 * `{ at, level, exclusive? }` `thresholds` for a fixed absolute scale (recovery views use this
 * to keep their semantic bands stable); omitting it preserves the balance behavior.
 */
export default function BodyMap({ load = {}, thresholds, body = 'male', onMuscle, selected, className = '' }) {
  const paths = useBodyPaths()
  const levels = levelsOf(load, thresholds)
  const g = paths && (paths[body] || paths.male)
  return (
    <div className={'bodymap ' + className}>
      {g ? <>
        <View view={g.front} levels={levels} onMuscle={onMuscle} selected={selected} />
        <View view={g.back} levels={levels} onMuscle={onMuscle} selected={selected} />
      </> : <div className="bm-ph" aria-hidden="true" />}
    </div>
  )
}

export function BodyMapLegend() {
  return <div className="hm-legend" aria-label={`${t('Less')} ${t('More')}`}>
    {t('Less')} <div className="hm-c l0" /><div className="hm-c l1" /><div className="hm-c l2" />
    <div className="hm-c l3" /><div className="hm-c l4" /> {t('More')}
  </div>
}
