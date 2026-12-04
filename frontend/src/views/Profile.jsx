// Profile: who you are on Olympus and everything about your own training in one place.
// Overview (this week at a glance: the days you trained, totals against last week, the muscles
// worked and the week's workouts), Stats (the full Stats screen), Posts. Body weight, measurements
// and photos are on their own page (views/BodyTracking.jsx, Body & wellbeing under Training). Was: Body (body weight,
// measurements, progress photos) and, with a server profile, your Posts. The month calendar
// opens from the calendar button in the header. The screens that used to be tabs (Today, Plan,
// Exercises, Body) are one row of shortcuts under the header card; Settings is the gear.
// v2 (Dec 2026): the screen was simplified for being overwhelming. Two header buttons instead of
// four (Medals has its card in Overview, the theme its row in Settings › Look & Home), the
// shortcuts in one row instead of five rows at the bottom, and the week named once.
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t, tn } from '../lib/i18n.js'
import { socialReady, fetchProfile, socialErrorText, runsServer } from '../lib/social.js'
import { streakWeeks } from '../lib/history.js'
import { Button, Segmented, Section, Row } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import { Avatar, Name, avatarSheet, PostCard, profileSheet, connectionsSheet, composeSheet, POSTED_EVENT } from '../components/Social.jsx'
import { useSocial } from '../store/useSocial.js'
import { useConnectionTrouble } from '../components/SyncBanner.jsx'
import { WorkoutRow, workoutDetailSheet, logPastWorkoutSheet, calendarSheet, dayWorkoutsSheet, dayOverrideSheet } from '../sheets.jsx'
import BodyMap from '../components/BodyMap.jsx'
import { muscleWeekSheet } from '../components/MuscleWeek.jsx'
import StrengthLevels from '../components/StrengthLevels.jsx'
import { MedalsCard, rememberSocial } from '../components/Medals.jsx'
import { Avatar as CoachAvatar } from '../components/Hercules.jsx'
import { weekSummary } from '../lib/week-summary.js'
import { loadOfWorkouts } from '../lib/muscles.js'
import { todayISO, fmtDate, fmtNum, fmtDur, fmtVol, DAYS, isoOf, startOfWeek, weekStartOf } from '../lib/format.js'
import { dateLocale } from '../lib/i18n-core.js'
import '../profile.css'
import Stats from './Stats.jsx'
import '../social.css'
import { CalendarDayIcon, BarbellIcon, FlipCalendarIcon, PulseIcon } from '../components/LiveIcons.jsx'
import { inviteSheet, feedbackSheet, supportSheet } from '../components/Community.jsx'
import { openAccountSheet } from './MobileOnboarding.jsx'
import { MOBILE } from '../lib/mobile.js'
import { DEFAULT_SERVER } from '../lib/app-info.js'
import { useScreenTour } from '../components/Calliope.jsx'

const TABS = ['overview', 'stats', 'posts']

// "+12%" against last week, or nothing when there is nothing to compare with.
function Delta({ now, before }) {
  if (!before) return null
  const pct = Math.round((now - before) / before * 100)
  if (!pct) return <span className="ov-delta">=</span>
  return <span className={'ov-delta ' + (pct > 0 ? 'up' : 'down')}>{pct > 0 ? '+' : ''}{pct}%</span>
}

// "16 – 22 Nov": the days of a week, in the reader's language.
function weekRange(days) {
  const a = new Date(days[0].iso + 'T12:00:00'), b = new Date(days[6].iso + 'T12:00:00')
  const m = d => d.toLocaleDateString(dateLocale(), { month: 'short' })
  return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${m(b)}` : `${a.getDate()} ${m(a)} – ${b.getDate()} ${m(b)}`
}

function OverviewTab({ S }) {
  const nav = useNavigate()
  // 0 is this week; going back one week at a time, never forward past today. A swipe does the same as the arrows.
  const [off, setOff] = useState(0)
  const touch = useRef(null)
  const now = todayISO()
  const ref = off ? (() => { const d = new Date(startOfWeek(now, weekStartOf(S))); d.setDate(d.getDate() + off * 7 + 3); return isoOf(d) })() : now
  const wk = weekSummary(S, ref, now)
  const go = n => setOff(o => Math.min(0, o + n))
  const onTouchEnd = e => {
    const a = touch.current, b = e.changedTouches?.[0]
    touch.current = null
    if (!a || !b) return
    const dx = b.clientX - a.x, dy = b.clientY - a.y
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(dx > 0 ? -1 : 1)
  }
  const label = off === 0 ? t('This week') : off === -1 ? t('Last week') : weekRange(wk.days)
  const { totals: cur, before } = wk
  const load = loadOfWorkouts(wk.workouts)
  const tiles = [
    [t('Workouts'), fmtNum(cur.count), cur.count, before.count],
    [t('Time'), cur.durMs >= 60000 ? fmtDur(cur.durMs) : '0', cur.durMs, before.durMs],
    [t('Volume'), fmtVol(Math.round(cur.vol), S.unit || 'kg'), cur.vol, before.vol],
    [t('Sets'), fmtNum(cur.sets), cur.sets, before.sets],
  ]
  return <>
    <div className="ov-week" onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }} onTouchEnd={onTouchEnd}>
      <div className="ov-nav">
        <button type="button" className="ov-arrow" onClick={() => go(-1)} aria-label={t('Previous week')}><Icon name="chevronLeft" /></button>
        <button type="button" className="ov-nav-l" onClick={() => setOff(0)} disabled={off === 0} aria-live="polite">
          <b>{label}</b>{off < -1 && <small>{weekRange(wk.days)}</small>}
        </button>
        <button type="button" className="ov-arrow" onClick={() => go(1)} disabled={off === 0} aria-label={t('Next week')}><Icon name="chevronRight" /></button>
      </div>
      {/* The week's name is said once, by the switcher above; the streak sits under it. */}
      <div className="ov-week-h">
        <span className={'ov-streak' + (streakWeeks(S) ? '' : ' cold')}><Icon name="flame" />{t('{0} week streak', streakWeeks(S))}</span>
      </div>
      <div className="ov-days">
        {/* A day is a button, as in the calendar: a trained day lists its workouts, any other day
            opens its plan and note (sheets.jsx dayWorkoutsSheet, dayOverrideSheet). */}
        {wk.days.map(d => <button type="button" key={d.iso} className={'ov-day' + (d.trained ? ' on' : '') + (d.today ? ' now' : '') + (d.future ? ' later' : '')}
          aria-label={fmtDate(d.iso, true)} onClick={() => {
            const ws = (S.workouts || []).filter(w => w.d === d.iso).sort((a, b) => (a.start || 0) - (b.start || 0))
            if (ws.length) dayWorkoutsSheet(d.iso, ws); else dayOverrideSheet(d.iso)
          }}>
          <span className="ov-dot">{d.trained ? <Icon name="check" /> : new Date(d.iso + 'T12:00:00').getDate()}</span>
          <span className="ov-dn">{t(DAYS[d.day])}</span>
        </button>)}
      </div>
      <div className="ov-tiles">
        {/* Every tile opens the workouts themselves (History), newest first. */}
        {tiles.map(([l, v, n, b]) => <button key={l} className="ov-tile" onClick={() => nav('/history')}><div className="ov-l">{l}</div><div className="ov-v">{v}</div><Delta now={n} before={b} /></button>)}
      </div>
      {before.count > 0 && <div className="ov-vs small muted">{off === 0 ? t('Compared with last week') : t('Compared with the week before')}</div>}
    </div>

    {/* The medals live here, on their card, not as one more icon in the header. */}
    <div data-tour="medals"><MedalsCard /></div>

    {wk.workouts.length > 0 && <div className="ov-card">
      <h3>{off === 0 ? t('Muscles this week') : t('Muscles')}</h3>
      {/* A muscle opens the exercises that trained it this week, the biggest share first. */}
      <BodyMap className="tappable" load={load} body={S.body} onMuscle={slug => muscleWeekSheet(slug, wk.workouts)} />
      <div className="small dim" style={{ textAlign: 'center', marginTop: 6 }}>{t('Tap a muscle to see its exercises.')}</div>
    </div>}

    <div className="row between" style={{ margin: '16px 2px 8px' }}>
      <h3 style={{ margin: 0 }}>{off === 0 ? t('This week’s workouts') : t('Workouts')}</h3>
      <button className="plan-textbtn" onClick={() => nav('/history')}>{t('All workouts')}</button>
    </div>
    {wk.workouts.length ? <div className="list">{wk.workouts.map(w => <WorkoutRow key={w.id} w={w} onClick={() => workoutDetailSheet(w)} />)}</div>
      : <div className="ov-none">
        <Icon name="dumbbell" />
        <div>{off === 0 ? t('No workouts this week yet.') : t('No workouts this week.')}</div>
        {off === 0 && <Button size="sm" variant="primary" icon="play" onClick={() => nav('/workout')}>{t('Start a workout')}</Button>}
      </div>}
    <div style={{ height: 10 }} />
    <Button icon="plus" onClick={() => logPastWorkoutSheet()}>{t('Log a past workout')}</Button>
    {/* Folded: opened when wanted, never the first thing on the page. */}
    <div style={{ height: 16 }} />
    <StrengthLevels />
  </>
}

function PostsTab({ posts, setPosts, error, onRetry }) {
  if (error) return <div className="empty">{error}<div style={{ marginTop: 12 }}><Button size="sm" variant="tinted" icon="reset" onClick={onRetry}>{t('Try again')}</Button></div></div>
  if (posts === null) return <div className="empty">{t('Loading…')}</div>
  const change = p => setPosts(list => list.map(x => (x.id === p.id ? p : x)))
  const remove = p => setPosts(list => list.filter(x => x.id !== p.id))
  return posts.length ? posts.map(p => <PostCard key={p.id} post={p} onChange={change} onDelete={remove} />)
    : <div className="feed-note">
      <h3>{t('No posts yet')}</h3>
      <p>{t('Share a workout and the people who follow you will see it in their feed.')}</p>
      <Button variant="primary" icon="share" onClick={() => composeSheet()}>{t('Share a workout')}</Button>
    </div>
}

export default function Profile() {
  // Calliope shows this screen the first time it is opened (components/Calliope.jsx).
  useScreenTour('profile')
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const ready = socialReady(user)
  const trouble = useConnectionTrouble()
  const requests = useSocial(s => s.requests)
  const wanted = params.get('tab')
  const tab = TABS.includes(wanted) && (wanted !== 'posts' || ready) ? wanted : 'overview'
  // In the address, not in state: back from History or a measurement lands on the same tab.
  const setTab = v => setParams(v === 'overview' ? {} : { tab: v }, { replace: true })

  const [me, setMe] = useState(null)
  const [posts, setPosts] = useState(null)
  const shownPosts = useRef(null)
  shownPosts.current = posts
  const [error, setError] = useState(null)
  const load = () => {
    if (!ready) return
    setError(null)
    fetchProfile('').then(r => { setMe(r.user); setPosts(r.posts || []); rememberSocial({ posts: r.user?.posts, followers: r.user?.followers }) }, e => setError(socialErrorText(e, t)))
  }
  useEffect(load, [ready, user?.id])
  useEffect(() => {
    const onPosted = e => {
      const p = e.detail
      if (!p?.id) return
      // A post changed after the fact (a title or photos added after the workout) replaces its copy.
      if (shownPosts.current?.some(x => x.id === p.id)) { setPosts(list => list.map(x => (x.id === p.id ? { ...x, ...p } : x))); return }
      setPosts(list => (list && !list.some(x => x.id === p.id) ? [p, ...list] : list))
      setMe(m => (m ? { ...m, posts: m.posts + 1 } : m))
    }
    window.addEventListener(POSTED_EVENT, onPosted)
    return () => window.removeEventListener(POSTED_EVENT, onPosted)
  }, [])

  const name = user?.name || t('You')
  const counts = ready && me
    ? [[S.workouts.length, t('Workouts'), () => nav('/history')],
      [me.followers, t('Followers'), () => connectionsSheet(me.id, 'followers', true)],
      [me.following, t('Following'), () => connectionsSheet(me.id, 'following', true)],
      [me.posts, t('Posts'), () => setTab('posts')]]
    : [[S.workouts.length, t('Workouts'), () => nav('/history')],
      [streakWeeks(S), t('Week streak'), () => setTab('overview')],
      [S.workouts.reduce((n, w) => n + (Array.isArray(w.prs) ? w.prs.length : 0), 0), t('PRs'), () => nav('/history')]]

  const options = [
    { value: 'overview', label: t('Overview') },
    { value: 'stats', label: t('Stats') },
    ...(ready ? [{ value: 'posts', label: t('Posts') }] : []),
  ]

  return <div className="narrow">
    <div className="hdr">
      <div><h1>{t('Profile')}</h1></div>
      <div className="hdr-actions">
        <button className="iconbtn" onClick={() => calendarSheet()} aria-label={t('Calendar')}><Icon name="calendar" /></button>
        <button className="iconbtn" data-tour="settings" onClick={() => nav('/settings')} aria-label={trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')}>
          <Icon name="gear" />{trouble && <span className="tab-dot" aria-hidden="true" />}
        </button>
      </div>
    </div>

    <div className="prof prof-hero neon">
      {ready && me
        ? <button className="prof-av" onClick={() => avatarSheet(me, u => setMe(m => ({ ...m, ...u })))} aria-label={t('Change profile picture')}>
          <Avatar user={{ ...user, avatar: me.avatar }} size="lg" />
          <span className="prof-av-cam" aria-hidden="true"><Icon name="camera" /></span>
        </button>
        : <Avatar user={user || { id: 'local', name }} size="lg" />}
      <div className="prof-n">{ready && runsServer(me) ? <Name user={{ ...me, name }} /> : name}</div>
      {ready && me?.private && <p className="prof-bio small"><Icon name="lock" className="person-lock" /> {t('Private profile')}</p>}
      {ready && me?.bio && <p className="prof-bio">{me.bio}</p>}
      {ready && requests > 0 && <Button size="sm" variant="tinted" icon="person" style={{ marginTop: 10 }} onClick={() => nav('/notifications')}>
        {tn('{0} follow request', '{0} follow requests', requests)}</Button>}
      {!ready && <p className="prof-bio">{t('Training on this device only.')}</p>}
      {/* Olympus: no account yet. What one adds, and the way to make it; the training comes along. */}
      {!ready && MOBILE && DEFAULT_SERVER && <div className="prof-noacct">
        <p className="small muted">{t('With an account you get the feed and friends, the AI coaches, invites and your training synced and safe in the cloud. What you logged here comes with you.')}</p>
        <div className="prof-actions">
          <Button size="sm" variant="primary" icon="person" onClick={() => openAccountSheet('signup')}>{t('Create account')}</Button>
          <Button size="sm" icon="key" onClick={() => openAccountSheet('login')}>{t('Sign in')}</Button>
        </div>
      </div>}
      <div className="prof-counts">
        {counts.map(([v, l, go]) => <button key={l} onClick={go}><span className="v">{v}</span><span className="l">{l}</span></button>)}
      </div>
      {ready && <div className="prof-actions">
        <button type="button" className="prof-act soft" onClick={() => profileSheet(me, u => setMe(m => ({ ...m, ...u })))}>
          <span className="prof-act-i"><Icon name="pencil" /></span>{t('Edit profile')}</button>
        <button type="button" className="prof-act bold" onClick={() => composeSheet()}>
          <span className="prof-act-i"><Icon name="plus" /></span>{t('New post')}</button>
      </div>}
    </div>


    {/* The four screens that used to be tabs, one row of shortcuts instead of a list of rows at
        the bottom of the page: seen without scrolling, and a thumb's width apart (min 72 px). */}
    <nav className="prof-go" aria-label={t('Training')}>
      {[[<CalendarDayIcon key="i" />, t('Today'), '/today', 'var(--orange)'],
        [<FlipCalendarIcon key="i" />, t('Plan'), '/plan', 'var(--acc)'],
        [<BarbellIcon key="i" />, t('Exercises'), '/library', 'var(--blue)'],
        [<PulseIcon key="i" />, t('Body'), '/body', 'var(--teal)']].map(([icon, label, to, tint]) =>
        <button type="button" key={to} className="prof-go-b" onClick={() => nav(to)}>
          <span className="prof-go-i" style={{ '--tint': tint }} aria-hidden="true">{icon}</span>
          <span className="prof-go-l">{label}</span>
        </button>)}
    </nav>

    <Segmented className="prof-tab" value={tab} onChange={setTab} options={options} />

    {tab === 'overview' && <OverviewTab S={S} />}
    {tab === 'stats' && <Stats embedded />}
    {tab === 'posts' && <PostsTab posts={posts} setPosts={setPosts} error={error} onRetry={load} />}

    <div style={{ height: 18 }} />
    {/* Olympus: the AI coaches, full screen (views/CoachAI.jsx). */}
    {ready && <button className="prof-ai" onClick={() => nav('/ai')}>
      <span className="prof-ai-avs"><CoachAvatar coach="hercules" size="md" badge={false} /><CoachAvatar coach="athena" size="md" /></span>
      <span className="grow"><b>{t('AI coach')}</b><span className="small muted">{t('Hercules and Athena: your conversations, full screen')}</span></span>
      <Icon name="chevronRight" className="chev" />
    </button>}
    {/* Olympus: bringing friends, telling the developer what to change, and for the founder the dashboard. */}
    {ready && <Section title={t('Olympus')}>
      <Row icon="person" iconTint="var(--acc)" title={t('Invite friends')} accessory="chevron" onClick={inviteSheet} />
      <Row icon="envelope" iconTint="var(--blue)" title={t('Send feedback')} accessory="chevron" onClick={feedbackSheet} />
      <Row icon="help" iconTint="var(--green)" title={t('Contact support')} accessory="chevron" onClick={supportSheet} />
      {runsServer(user) && <Row icon="chartLine" iconTint="var(--indigo)" title={t('Owner dashboard')} accessory="chevron" onClick={() => nav('/owner')} />}
    </Section>}
  </div>
}
