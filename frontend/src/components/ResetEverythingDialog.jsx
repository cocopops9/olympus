import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { confirmWordMatches } from '../lib/reset-confirm.js'
import { Button } from './ui.jsx'

// The confirmation in front of "Reset everything" when the profile holds anything (see
// lib/reset-confirm.js for why one tap is not enough). It shows what goes, says honestly whether
// a copy survives, offers a backup on the spot, and keeps the delete button disabled until the
// confirmation word is typed.
export default function ResetEverythingDialog({ inventory, signedIn, onExport, onConfirm, close }) {
  const [typed, setTyped] = useState('')
  // The word itself is translated: what the person reads on the button is what they type.
  const word = t('DELETE')
  const ok = confirmWordMatches(typed, word)
  const confirm = () => { if (!ok) return; close(); onConfirm && onConfirm() }
  const rows = [
    [t('Workouts'), inventory.workouts],
    [t('Routines'), inventory.routines],
    [t('Weigh-ins'), inventory.bodyweight],
    [t('Custom exercises'), inventory.customEx],
  ].filter(([, n]) => n > 0)
  return <div className="reset-confirm">
    <h3 style={{ marginBottom: 8, textAlign: 'center' }}>{t('Reset everything?')}</h3>
    <div className="muted" style={{ lineHeight: 1.5, marginBottom: 12, textAlign: 'center' }}>
      {signedIn
        ? t('Deletes these from your profile on the server and on every signed-in device, along with photos, videos and settings. The server keeps one copy from before the reset, which you can bring back from Settings > Data. A later reset replaces that copy.')
        : t('Deletes these from this device, along with photos, videos and settings. No copy is kept anywhere, so export a backup first if you might want them back.')}
    </div>
    <div className="list reset-confirm-list" style={{ marginBottom: 12 }}>
      {rows.map(([label, n]) => <div key={label} className="item">
        <div className="grow">{label}</div>
        <b className="num" style={{ color: 'var(--red)' }}>{n}</b>
      </div>)}
    </div>
    {onExport && <Button variant="ghost" className="reset-confirm-export" onClick={onExport}>{t('Export a backup first')}</Button>}
    <label className="small dim" htmlFor="reset-confirm-word" style={{ display: 'block', margin: '12px 0 6px' }}>
      {t('Type {0} to confirm', word)}
    </label>
    <input id="reset-confirm-word" className="input" value={typed} placeholder={word}
      autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done"
      onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') confirm() }} />
    <div style={{ height: 14 }} />
    <button className="btn danger" disabled={!ok} onClick={confirm}>{t('Delete everything')}</button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={() => close()}>{t('Cancel')}</Button>
  </div>
}
