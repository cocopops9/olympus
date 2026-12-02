import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import Elapsed from './Elapsed.jsx'
import { isPaused } from '../lib/workout-clock.js'
import { useSocial } from '../store/useSocial.js'

// Module scope, not TabBar's render body. Declared inside it, `Tab` was a new function on every
// render, so React saw a different component type each time and threw the button away and built a
// fresh one — on a bar that is fixed on screen, and once a second for the whole of a rest. The
// state it took with it is the DOM node itself: focus, the :active tint, any in-flight transition.
// `dot`: a connection problem (Profile). `badge`: unread notifications (Home), a count.
function Tab({ active, icon, label, onClick, dot, badge }) {
  const said = dot ? label + ', ' + t('Connection problem') : badge ? label + ', ' + t('New notifications') : undefined
  return (
    <button className={active ? 'on' : ''} onClick={onClick} aria-label={said}>
      <span className="tab-ic"><Icon name={icon} />{dot && <span className="tab-dot" aria-hidden="true" />}
        {!dot && badge > 0 && <span className="tab-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}</span><span>{label}</span>
    </button>
  )
}

export default function TabBar({ onStart }) {
  const nav = useNavigate()
  const loc = useLocation()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const isGuest = useStore(s => s.isGuest())
  const news = useSocial(s => s.unread + s.requests)
  if (!user && !isGuest) return null
  const cur = loc.pathname.split('/')[1] || 'home'
  // Telos (docs/dev/TELOS.md): four tabs and the Start bubble. Each tab owns the screens reached
  // from it; You (the profile, body, library, settings) opens from the avatar at the top right of
  // every main screen, so those screens light no tab.
  const TODAY = new Set(['home', 'today', 'checkin'])
  const PLAN = new Set(['plan'])
  const PROGRESS = new Set(['stats', 'history', 'muscles', 'structural-balance', 'medals'])
  const CLUB = new Set(['club', 'u', 'notifications', 'post', 'chats'])
  const on = k => ({ today: TODAY, plan: PLAN, progress: PROGRESS, club: CLUB })[k].has(cur)

  const running = !!S.active && cur !== 'workout' && !S.active.editingWorkoutId && !S.active.backfill && S.active.start > 0
  const startWorkout = () => {
    // Olympus: no session running opens the Workout screen (views/WorkoutStart.jsx), where today's
    // routine is the first card with its Start button, rather than starting it on the spot.
    nav('/workout')
  }

  return (
    <nav id="tabbar">
      <div className="tb-bar">
        <Tab active={on('today')} icon="house" label={t('Today')} onClick={() => nav('/home')} />
        <Tab active={on('plan')} icon="calendar" label={t('Plan')} onClick={() => nav('/plan')} />
        <Tab active={on('progress')} icon="chart" label={t('Progress')} onClick={() => nav('/stats')} />
        <Tab active={on('club')} icon="people" label={t('Club')} badge={news} onClick={() => nav('/club')} />
      </div>
      {/* Start: the button it always was, now a bubble of its own beside the bar. On the workout
          screen itself there is nothing to resume, so it stays lit (#29); anywhere else it brings
          you back to the exercise you were on — the marker is kept in S.active.cur and never moves
          on its own (#21). The glyph is always play: start and resume are one concept. A live
          session you stepped away from shows its running time in the bubble, the button still
          named Resume; a past workout being edited or logged after the fact has no clock to run. */}
      <button className={'start' + (S.active ? ' rec' : '') + (S.active && cur === 'workout' ? ' on' : '')} onClick={startWorkout}
        aria-label={running ? t('Resume') : undefined}>
        {/* Paused (lib/workout-clock.js), the button says so: the pause glyph instead of play. */}
        <span className="cir">{running
          ? <span className="tab-time"><Elapsed active={S.active} /></span>
          : <Icon name="play" />}</span>
        {running ? <span className="sr-only">{isPaused(S.active) ? t('Paused') : t('Resume')}</span>
          : <span className="sr-only">{S.active ? (cur === 'workout' ? t('Workout') : S.active.editingWorkoutId ? t('Edit workout') : t('Resume')) : t('Workout')}</span>}
      </button>
    </nav>
  )
}
