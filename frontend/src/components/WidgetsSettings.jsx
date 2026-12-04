// Settings → Widgets (Telos, Android): the six home-screen widgets, each with an Add button that
// asks the launcher to place it (it shows its own confirmation), and how much of the wallpaper the
// glass lets through. The widgets themselves are native (android TelosWidgets.java); what they
// say comes from lib/widgets.js.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { Section, Segmented } from './ui.jsx'
import Icon from './Icon.jsx'
import { pinWidget, widgetInfo, widgetsSupported } from '../lib/widget-sync.js'
import { widgetLookOf } from '../lib/widgets.js'
import { useUI } from '../store/useUI.js'

// The order of the picker, with the size each takes on a 4-column home screen.
export const WIDGETS = [
  { kind: 'today', size: '4 × 2', icon: 'play', title: () => t('Today'), what: () => t('What to train today, and one tap to start it.') },
  { kind: 'week', size: '4 × 1', icon: 'calendar', title: () => t('This week'), what: () => t('The days done and the ones still to come.') },
  { kind: 'streak', size: '2 × 2', icon: 'flame', title: () => t('Week streak'), what: () => t('Weeks in a row, and this week toward keeping it.') },
  { kind: 'recovery', size: '2 × 2', icon: 'figureStrength', title: () => t('Recovery'), what: () => t('How ready you are, which muscles are fresh.') },
  { kind: 'weight', size: '2 × 2', icon: 'scale', title: () => t('Body weight'), what: () => t('The last weigh-in, the week and the trend.') },
  { kind: 'rest', size: '4 × 1', icon: 'timer', title: () => t('Rest timer'), what: () => t('Your rest counting down live during a workout.') },
]

export default function WidgetsSettings() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const [info, setInfo] = useState(null)
  useEffect(() => {
    let gone = false
    widgetsSupported().then(ok => (ok ? widgetInfo() : null)).then(i => { if (!gone) setInfo(i || { pin: false, placed: {}, none: true }) })
    return () => { gone = true }
  }, [])
  const add = async kind => {
    const ok = await pinWidget(kind)
    if (!ok) toast(t('Touch and hold an empty spot on your home screen, then Widgets, then Telos.'))
    // The launcher answers later, in its own dialog; ask again what is placed when the app comes back.
    setTimeout(() => widgetInfo().then(setInfo).catch(() => {}), 4000)
  }

  if (info?.none) {
    return <Section footer={t('Home-screen widgets are on Android for now.')}>
      <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('Widgets')}</span></span></div>
    </Section>
  }

  return <>
    <p className="wg-intro">{t('Add one here, or from your home screen: touch and hold an empty spot, then Widgets, then Telos.')}</p>
    <Section title={t('Look')} footer={t('How much of your wallpaper shows through. They follow your phone’s light or dark mode on their own.')}>
      <div className="lrow" data-find={t('Look')}>
        <Segmented
          className="seg-inline grow"
          options={[{ value: 'glass', label: t('Glass') }, { value: 'clear', label: t('Sheer') }, { value: 'solid', label: t('Solid') }]}
          value={widgetLookOf(S)}
          onChange={v => update(s => { s.widgetLook = v })}
        />
      </div>
    </Section>
    <Section title={t('Widgets')}>
      {WIDGETS.map(w => {
        const placed = (info?.placed?.[w.kind] || 0) > 0
        return <div key={w.kind} className="lrow wg-row" data-find={w.title()}>
          <span className={'wg-thumb wg-' + w.kind} aria-hidden="true"><Icon name={w.icon} /></span>
          <span className="lrow-m">
            <span className="lrow-t">{w.title()} <span className="wg-size">{w.size}</span></span>
            <span className="lrow-s">{placed ? t('On your home screen') : w.what()}</span>
          </span>
          {info?.pin !== false && <button type="button" className={'wg-add' + (placed ? ' on' : '')} onClick={() => add(w.kind)}>
            {placed ? <Icon name="check" /> : null}{placed ? t('Add another') : t('Add')}
          </button>}
        </div>
      })}
    </Section>
  </>
}
