import { useEffect, useLayoutEffect, useRef } from 'react'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { setWeightDecimals } from './lib/format.js'
import { accentValue, applyAccent } from './lib/accent.js'
import { needsDefaults, applyOlympusDefaults } from './lib/olympus-defaults.js'
import { reloginOnNewVersion } from './lib/relogin.js'
import { useUpdatePrompt } from './components/UpdatePrompt.jsx'
import UpdateBar from './components/UpdateBar.jsx'
import { aboutYouSheet } from './components/AboutYou.jsx'
import { useCalliope } from './components/Calliope.jsx'
import Onboarding, { useOnboardingGate } from './views/Onboarding.jsx'
import { DEMO as DEMO_BUILD } from './lib/demo.js'
import { useVoiceSetup } from './components/VoiceSetup.jsx'
import MedalsView, { MedalCelebration, useMedalWatcher } from './components/Medals.jsx'
import './voice-setup.css'
import { setLang, useLang, baseLang } from './lib/i18n.js'
import { effectiveLang } from './lib/default-lang.js'
import { setPlayOnSilent, setVibrate, setAlarmBuzzer } from './lib/sound.js'
import { buzzAsAlarm } from './lib/rest-alert.js'
import { setNav } from './lib/nav.js'
import { setSystemBarsLight } from './lib/system-bars.js'
import { initBackButton } from './lib/back.js'
import { useWakeLock } from './lib/wakelock.js'
import { installViewportGuard } from './lib/viewport-guard.js'
import { installChipDrag } from './lib/hchips.js'
import { syncPushSubscription } from './lib/push.js'
import { MOBILE, saveRemoteFile } from './lib/mobile.js'
import { setVoiceHint, measureVoices } from './lib/voice.js'
import { voiceHint } from './lib/voice-hint.js'
import { DEFAULT_SERVER } from './lib/app-info.js'
import { guestEntryAllowed } from './lib/guest.js'
import { exitWorkoutEdit, startFlow, bwSheet } from './sheets.jsx'
import { initWidgetSync, widgetRoute } from './lib/widget-sync.js'
import { effectiveRoutineIds } from './lib/history.js'
import { todayISO } from './lib/format.js'
import Icon from './components/Icon.jsx'
import TabBar from './components/TabBar.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import Modals from './components/Modals.jsx'
import Toast from './components/Toast.jsx'
import SyncBanner from './components/SyncBanner.jsx'
import RestTimer from './components/RestTimer.jsx'
import TimerFlash from './components/TimerFlash.jsx'
import { openDeviceLinkRedeem } from './components/Passkeys.jsx'
import Login from './views/Login.jsx'
import MobileOnboarding from './views/MobileOnboarding.jsx'
import Home from './views/Home.jsx'
import Feed from './views/Feed.jsx'
import Profile from './views/Profile.jsx'
import UserProfile from './views/UserProfile.jsx'
import Notifications from './views/Notifications.jsx'
import Chats, { ChatThread } from './views/Chats.jsx'
import PostView from './views/PostView.jsx'
import { startSocialPolling, stopSocialPolling } from './store/useSocial.js'
import { socialReady, runsServer } from './lib/social.js'
import CheckIn from './views/CheckIn.jsx'
import Plan from './views/Plan.jsx'
import RoutineEdit from './views/RoutineEdit.jsx'
import Workout from './views/Workout.jsx'
import Stats from './views/Stats.jsx'
import BodyTracking from './views/BodyTracking.jsx'
import History from './views/History.jsx'
import Library from './views/Library.jsx'
import Muscles from './views/Muscles.jsx'
import StructuralBalance from './views/StructuralBalance.jsx'
import ProgressPhotos from './views/ProgressPhotos.jsx'
import { SettingsRoute } from './views/Settings.jsx'
import Admin from './views/Admin.jsx'
import CoachChat from './views/CoachChat.jsx'
import CoachAI from './views/CoachAI.jsx'
import Measurements from './views/Measurements.jsx'
import CoachIntake from './views/CoachIntake.jsx'
import CoachSetup from './views/CoachSetup.jsx'
import Owner from './views/Owner.jsx'
import { useTelemetry } from './components/Community.jsx'
import { trackScreen } from './lib/telemetry.js'

// last known scrollY per route, so back-navigation can put the page where it was
const scrollPositions = new Map()

bindUI(useUI)   // lets the shared controls open sheets without importing the store at module scope

// theme === 'system' follows the OS/browser preference instead of a fixed choice.
const resolveTheme = theme => theme === 'light' || theme === 'dark'
  ? theme
  : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

function applyPrefs(theme, accent) {
  const de = document.documentElement
  de.dataset.theme = resolveTheme(theme)
  applyAccent(de, accent, de.dataset.theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = de.dataset.theme === 'light' ? '#eef1f6' : '#0a0c12'
  if (MOBILE) setSystemBarsLight(de.dataset.theme === 'light')
}

// Olympus: the installed app asks for the sign-in again after an install or an update
// (lib/relogin.js), once boot knows who is signed in.
function useReloginOnUpdate(ready, user) {
  const done = useRef(false)
  useEffect(() => {
    if (!MOBILE || !ready || done.current) return
    done.current = true
    // Signed out for good: the phone also forgets its saved sign-in (the token in its pairing file),
    // or the next start would take it back in at once, and the welcome screen is what comes up.
    reloginOnNewVersion({ current: __APP_VERSION__, signedIn: !!user, signOut: async o => {
      const st = useStore.getState()
      const r = await st.disconnectServer(o)
      if (r && r.owed && !r.stashed) return r
      await saveRemoteFile(null)
      st.setGuest(false)
      useStore.setState({ needsMobileOnboarding: true })
      return r
    } })
  }, [ready])
}

function Shell() {
  useEffect(() => { setVoiceHint(() => voiceHint(useStore.getState().S)); return () => setVoiceHint(null) }, [])
  // How fast this phone makes the coaches' natural voice, measured once a week a little after the
  // app opens, while no coach is talking (lib/voice.js measureVoices): a voice too slow for the
  // phone is then left out of the answers.
  useEffect(() => { if (!MOBILE) return; const t = setTimeout(() => { measureVoices() }, 15000); return () => clearTimeout(t) }, [])
  const navigate = useNavigate()
  const loc = useLocation()
  const navType = useNavigationType()
  const { S, user, ready, update } = useStore()
  useReloginOnUpdate(ready, user)
  useUpdatePrompt(ready)
  // iOS: whether timer sounds get past the ring/silent switch (Settings → Sounds). Page-level,
  // so it is applied here on load and on change rather than at each beep.
  useEffect(() => { setPlayOnSilent(!!S.soundOnSilent) }, [S.soundOnSilent])
  // Settings → Vibrate, the same way: one page-level switch rather than a check at each buzz.
  useEffect(() => { setVibrate(S.vibrate !== false) }, [S.vibrate])
  // Android app: "Vibrate when the phone is on silent" sends the end-of-rest buzz through the
  // native side as an alarm (#375). buzzAsAlarm answers false off Android, so iOS buzzes as before.
  useEffect(() => { setAlarmBuzzer(MOBILE && S.vibrate !== false && S.vibrateOnSilent ? buzzAsAlarm : null) }, [S.vibrate, S.vibrateOnSilent])
  // On the Olympus phone app an account is required: a guest stays on the welcome screen.
  const isGuest = useStore(s => s.isGuest()) && guestEntryAllowed({ mobile: MOBILE, defaultServer: DEFAULT_SERVER })
  const needsMobileOnboarding = useStore(s => s.needsMobileOnboarding)
  const langV = useLang()   // re-renders the whole shell when the language (pack) changes
  useEffect(() => { setNav(navigate) }, [navigate])
  // Telos home-screen widgets (Android): kept current from the store and the rest timer, and a tap
  // on one lands here (lib/widget-sync.js). Start begins today's plan as the Today screen's button
  // does; a session already under way wins.
  useEffect(() => {
    initWidgetSync({
      getS: () => useStore.getState().S,
      getTimer: () => useUI.getState().timer,
      subscribe: fn => { useStore.subscribe(fn); useUI.subscribe(fn) },
      onOpen: target => {
        const go = widgetRoute(target)
        const S0 = useStore.getState().S
        if (go.action === 'weigh') { navigate('/body'); bwSheet(); return }
        if (go.action === 'start') {
          const ids = effectiveRoutineIds(S0, todayISO())
          if (S0.active || !ids.length) navigate('/workout')
          else { navigate('/home'); startFlow(ids) }
          return
        }
        navigate(go.path)
      },
    })
  }, [navigate])
  const lastEditPath = useRef(loc.pathname)
  // Any in-app route exit, browser back included, returns to the persisted draft and asks for a
  // save decision. Reload needs no prompt because the draft itself is already in local storage.
  useEffect(() => {
    const previous = lastEditPath.current
    lastEditPath.current = loc.pathname
    // The live store, not this render's S: a save that just closed the editor may not have
    // reached this render yet, and asking again would offer to delete the workout it saved.
    if (previous !== '/workout' || !useStore.getState().S.active?.editingWorkoutId || loc.pathname === '/workout') return
    const destination = loc.pathname + loc.search
    navigate('/workout', { replace: true })
    exitWorkoutEdit(() => navigate(destination, { replace: true }))
  }, [loc.pathname, loc.search, S.active?.editingWorkoutId, navigate])
  // A preset key, or the user's own colour as '#rrggbb' (lib/accent.js), already checked.
  const accent = accentValue(S)
  useEffect(() => { applyPrefs(S.theme, accent) }, [S.theme, accent])
  // The app's own colour moved from green to gold. Once per profile, a copy still on the old
  // default becomes gold; `accentGold` marks it done, so a green picked afterwards stays green.
  // The pre-workout weigh-in question goes off the same way (lib/olympus-defaults.js).
  useEffect(() => {
    if (!ready || !needsDefaults(S)) return
    update(applyOlympusDefaults)
  }, [ready, S.accentGold, S.accentCobalt, S.weighInQuiet, update])
  const touring = useCalliope(s => !!s.tour)
  // Sex, birth date and body weight, for the strength levels: asked once per profile, a moment
  // after it is ready (components/AboutYou.jsx), never over a workout or another sheet.
  useEffect(() => {
    // Not while Calliope is showing someone around: the welcome asks it itself when it ends.
    if (!ready || !user || S.aboutAsked || S.birth || S.active || touring || import.meta.env?.MODE === 'test') return
    const tm = setTimeout(() => { if (!useUI.getState().sheets.length && !useStore.getState().S.aboutAsked) aboutYouSheet() }, 2500)
    return () => clearTimeout(tm)
  }, [ready, user?.id, S.aboutAsked, S.birth, !!S.active, touring])
  // The coaches' offline voice: downloaded on the first start, offered for a language picked later.
  useVoiceSetup({ ready: ready && !!(user || isGuest), blocked: needsMobileOnboarding || touring, lang: langV })
  useMedalWatcher(ready && !!(user || isGuest) && !needsMobileOnboarding)
  // 'system' needs to react live if the OS theme flips while the app is open, not just on
  // the next mount — a fixed 'dark'/'light' choice never re-fires this since matchMedia
  // isn't consulted for those.
  useEffect(() => {
    if (S.theme !== 'system' || !window.matchMedia) return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyPrefs(S.theme, accent)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [S.theme, accent])
  // A profile that never picked a language follows the instance default or the browser (#303) —
  // worked out here, on this device, and never written into the synced state (lib/default-lang.js).
  const config = useStore(s => s.config)
  const lang = effectiveLang(S, config)
  useEffect(() => { setLang(lang, S.enParens?.[baseLang(lang)] ?? true, S.enOnly?.[baseLang(lang)] === true) }, [lang, S.enParens, S.enOnly])
  // Same shape as the language: a module-level display setting, pushed when it changes (#139).
  useEffect(() => { setWeightDecimals(S.wdec) }, [S.wdec])
  useEffect(() => { document.documentElement.lang = lang }, [langV, lang])
  // Forward navigation starts at the top; going back lands where you left off.
  // The position is recorded from scroll events rather than read at route
  // change, because by then a shorter page may already have clamped it.
  const pathRef = useRef(null)
  // iOS leaves the page displaced after the keyboard goes away (see lib/viewport-guard.js).
  useEffect(() => installViewportGuard(), [])
  // Click-drag a horizontal chip strip to scroll it sideways (lib/hchips.js) — on a desktop
  // browser there's otherwise no way to reach the filters past the edge.
  useEffect(() => installChipDrag(), [])
  // Once per signed-in boot, hand the server this browser's push subscription again (see
  // lib/push.js): a subscription the instance lost is back before the next reminder is due,
  // with nobody having to visit Settings. Web only — the APK has no service worker.
  useEffect(() => {
    if (MOBILE || !user || !ready) return
    syncPushSubscription().catch(() => {})
  }, [user?.id, ready])
  // Olympus: the unread count behind the Home tab's dot, asked once a minute while signed in to a
  // server (store/useSocial.js). A guest or a phone kept local has no feed to ask about.
  const social = ready && socialReady(user)
  // Olympus: usage statistics, for a person who agreed (components/Community.jsx, lib/telemetry.js).
  const telemetry = useTelemetry({ ready, server: social, path: loc.pathname })
  useEffect(() => { if (telemetry) trackScreen(loc.pathname) }, [telemetry, loc.pathname])
  useEffect(() => {
    if (!social) return
    startSocialPolling()
    return () => stopSocialPolling()
  }, [social, user?.id])
  // Opened from a device-link QR code (#95): once boot knows who is here, the sheet that redeems
  // it opens by itself — over the sign-in screen, or over the app for a guest or a signed-in
  // browser. Once per visit; closed, the code stays for the sign-in screen's own button.
  const linkCode = useStore(s => s.linkCode)
  const linkOffered = useRef(false)
  useEffect(() => {
    if (!ready || !linkCode || linkOffered.current) return
    linkOffered.current = true
    openDeviceLinkRedeem()
  }, [ready, linkCode])
  useEffect(() => {
    const onScroll = () => {
      // Modals pins the body while a sheet is open; scrollY is 0 then, not a position.
      if (document.body.style.position === 'fixed') return
      scrollPositions.set(pathRef.current, window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useLayoutEffect(() => {
    const first = pathRef.current === null
    const samePath = pathRef.current === loc.pathname
    pathRef.current = loc.pathname
    // A fresh load arrives as a POP with nothing remembered. It goes to the top like any new
    // route — now, not a frame later: that frame landed on top of a scroll a view made on mount
    // (the superset card centring its row, views/Workout.jsx), and a smooth scroll cut off by a
    // scrollTo is simply gone.
    if (navType !== 'POP' || first) { window.scrollTo(0, 0); return }
    // A POP that stays on the route we are on is not a back-navigation: it is the history
    // entry a sheet pushed (Modals.jsx, #63) being unwound as the sheet closes. Nothing new
    // mounted, Modals puts the page back where it was itself, and a view that scrolled on
    // purpose because the sheet closed — the workout list going to the current exercise after
    // ⋯ → Layout → List (#224) — must not be dragged back to a position recorded before that
    // scroll's event had even been dispatched.
    if (samePath) return
    const y = scrollPositions.get(loc.pathname) || 0
    // the restored view needs a layout pass before it is tall enough to scroll to y
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, y))
    return () => window.cancelAnimationFrame(frame)
  }, [loc.pathname, navType])
  // bound to the workout, not to the route — checking Stats mid-session keeps the screen on
  useWakeLock(!!S.active && !S.active.editingWorkoutId && S.keepAwake !== false)
  // A running workout has the whole screen (v1.3.11): no tab bar, and the rest bar docks to the
  // bottom edge in its place. Its header's ⌄ goes back to the app, where the tab bar's Resume
  // brings it back.
  const inWorkout = loc.pathname === '/workout' && !!S.active
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', inWorkout)
    return () => document.body.classList.remove('no-tabbar')
  }, [inWorkout])
  // The chat owns the bottom of the screen as well: its composer sits where the tabs would be.
  // The first-launch card has no tabs either: they changed the route behind it.
  // Telos: a new profile's first run (views/Onboarding.jsx) owns the screen until it is done.
  const onboarding = useOnboardingGate({ ready: ready && !!(user || isGuest), allowed: !needsMobileOnboarding && !DEMO_BUILD && import.meta.env?.MODE !== 'test' })
  const noTabs = inWorkout || loc.pathname === '/coach' || loc.pathname === '/ai' || needsMobileOnboarding || onboarding

  const authed = user || isGuest
  if (!ready && !authed) return (
    <div id="app">
      <div style={{ paddingTop: '44vh', display: 'flex', justifyContent: 'center', fontSize: 34, color: 'var(--label-3)' }}>
        <Icon name="dumbbell" />
      </div>
    </div>
  )

  return (
    <>
      {/* keyed on the route: a view that throws is contained, and switching tabs
          re-mounts the boundary, so the tab bar is always a way out */}
      <div id="app" className="vfade" key={loc.pathname}>
        <ErrorBoundary>
          {!authed ? (MOBILE && DEFAULT_SERVER ? <MobileOnboarding /> : <Login />) : needsMobileOnboarding ? <MobileOnboarding /> : onboarding ? <Onboarding /> : (
            <Routes>
              {/* Telos: Home is Today, the training dashboard; the social feed is the Club tab.
                  /today was Today's address while Home was the feed, and still leads there. */}
              <Route path="/home" element={<Home />} />
              <Route path="/today" element={<Navigate to="/home" replace />} />
              <Route path="/club" element={<Feed />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/u/:id" element={<UserProfile />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/chats" element={<Chats />} />
              <Route path="/chats/:id" element={<ChatThread />} />
              <Route path="/post/:id" element={<PostView />} />
              {/* Gym check-in — switched off in Settings, the route falls through to the
                  catch-all redirect below. */}
              {S.checkIn !== false && <Route path="/checkin" element={<CheckIn />} />}
              <Route path="/plan" element={<Plan />} />
              <Route path="/plan/r/:id" element={<RoutineEdit />} />
              <Route path="/workout" element={<Workout />} />
              <Route path="/stats" element={<Stats />} />
              <Route path="/history" element={<History />} />
              <Route path="/medals" element={<MedalsView />} />
              <Route path="/library" element={<Library />} />
              <Route path="/muscles" element={<Muscles />} />
              <Route path="/structural-balance" element={<StructuralBalance />} />
              <Route path="/progress-photos" element={<ProgressPhotos />} />
              <Route path="/measurements" element={<Measurements />} />
              <Route path="/body" element={<BodyTracking />} />
              <Route path="/settings" element={<SettingsRoute />} />
              <Route path="/settings/:page" element={<SettingsRoute />} />
              {/* The Coach screens gate themselves on the instance config; the routes exist
                  unconditionally so a deep link from a notification lands somewhere sane
                  rather than on the catch-all. */}
              <Route path="/coach" element={<CoachChat />} />
              <Route path="/ai" element={<CoachAI />} />
              <Route path="/coach/intake" element={<CoachIntake />} />
              <Route path="/coach/proposal" element={<Navigate to="/coach" replace />} />
              <Route path="/coach/setup" element={<CoachSetup />} />
              <Route path="/owner" element={runsServer(user) ? <Owner /> : <Navigate to="/home" replace />} />
              <Route path="/admin" element={user?.admin ? <Admin /> : <Navigate to="/home" replace />} />
              <Route path="*" element={<Navigate to="/home" replace />} />
            </Routes>
          )}
        </ErrorBoundary>
      </div>
      {/* Outside #app: the view's fade-in animates a transform, and a fixed element inside it
          would ride along with the page for the length of it. Decides for itself when to show —
          including on the sign-in screen, when the server has just ended the session. */}
      <SyncBanner />
      <UpdateBar />
      {!noTabs && <TabBar onStart={startFlow} />}
      {/* Telos (docs/dev/TELOS.md): no floating coach portrait, no guide standing on the screen.
          The AI coach opens from You and from Plan; the App guide lives in Settings. */}
      <RestTimer />
      <Modals />
      {authed && !needsMobileOnboarding && <MedalCelebration />}
      <Toast />
      <TimerFlash />
    </>
  )
}

export default function App() {
  const boot = useStore(s => s.boot)
  useEffect(() => { boot() }, [boot])
  // Android system back — sheet, then page, then press-again-to-exit (see lib/back.js)
  useEffect(() => {
    let stop = null, gone = false
    initBackButton().then(fn => { if (gone) fn(); else stop = fn })
    return () => { gone = true; stop?.() }
  }, [])
  return <HashRouter><Shell /></HashRouter>
}
