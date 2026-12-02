// Telos: the way to You (the profile, body, library and settings), at the top right of every main
// screen, the way Apple's own apps do it — it took the Profile tab's place in the tab bar
// (docs/dev/TELOS.md). Shows the first letter of the name, or a figure without one.
//
// With the connection banner switched off (Settings → Show connection status), a sync problem shows
// as a dot here, where the Profile tab used to carry it (#369, #330): Settings lives behind it.
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { useConnectionTrouble } from './SyncBanner.jsx'

export default function YouButton() {
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const trouble = useConnectionTrouble()
  const initial = [...(user?.name || '').trim()][0]?.toLocaleUpperCase() || ''
  const label = trouble ? t('You') + ', ' + t('Connection problem') : t('You')
  return <button className="you-btn" onClick={() => nav('/profile')} aria-label={label} title={t('You')}>
    {initial ? <span aria-hidden="true">{initial}</span> : <Icon name="person" />}
    {trouble && <span className="tab-dot" aria-hidden="true" />}
  </button>
}
