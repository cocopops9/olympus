// Olympus: setting up the personal structural balance (lib/structuralBalance-personal.js). The AI
// reads what the coaches know and describes how the person trains; they correct the text; the AI
// then picks the lifts of the cited tables that fit, and the screen shows them under "For you".
// Without the AI the text comes from the profile and the lifts from the fixed rules, and the
// dialog says so.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { t, getLang } from '../lib/i18n.js'
import { catalogue, cleanPlan, describeContext, localDescription, rulePlan, PERSONAL_ID, TEXT_MAX } from '../lib/structuralBalance-personal.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

const ask = body => api('/api/coach/balance', { method: 'POST', body: JSON.stringify({ ...body, lang: getLang() }) })

function Dialog({ close }) {
  const S = useStore(s => s.S)
  const uid = useStore(s => s.user?.id)
  const stored = cleanPlan(S.balancePersonal)
  const [text, setText] = useState(stored?.text || '')
  const [step, setStep] = useState(stored?.text ? 'edit' : 'reading')   // reading | edit | building
  const [offline, setOffline] = useState(false)
  const alive = useRef(true)
  // Set again on every mount: React's development double mount runs the cleanup once in between.
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const read = async () => {
    setStep('reading')
    const now = Date.now()
    try {
      const r = await ask({ mode: 'describe', context: describeContext(uid, useStore.getState().S, now) })
      if (!alive.current) return
      setText(String(r?.text || '').slice(0, TEXT_MAX) || localDescription(uid, useStore.getState().S, now))
      setOffline(!r?.text)
    } catch {
      if (!alive.current) return
      setText(localDescription(uid, useStore.getState().S, now))
      setOffline(true)
    }
    setStep('edit')
  }
  useEffect(() => { if (step === 'reading') read() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const save = (plan, note) => {
    useStore.getState().update(s => { s.balancePersonal = plan; s.balanceTemplate = PERSONAL_ID })
    close()
    useUI.getState().toast(note)
  }
  const build = async () => {
    const words = text.trim().slice(0, TEXT_MAX)
    if (!words) return
    setStep('building')
    const now = Date.now()
    try {
      const r = await ask({ mode: 'build', text: words, catalogue: catalogue() })
      const plan = cleanPlan({ ...r, text: words, by: 'ai', ts: now })
      if (!alive.current) return
      if (plan) return save(plan, t('Your structural balance is ready.'))
    } catch { /* the rules below */ }
    if (!alive.current) return
    save(rulePlan(useStore.getState().S, words, now), t('The AI could not answer: the lifts were chosen from your training style.'))
  }

  if (step === 'reading' || step === 'building') return <div className="pb pb-wait" aria-busy="true">
    <Icon name="sparkles" className="pb-spark" />
    <h3>{step === 'reading' ? t('Reading what your coaches know about you…') : t('Choosing the lifts for you…')}</h3>
    <p className="small muted">{t('This takes a few seconds.')}</p>
  </div>

  return <div className="pb">
    <h3 style={{ marginBottom: 4 }}><Icon name="sparkles" /> {t('Your training, as the AI sees it')}</h3>
    <p className="small muted" style={{ marginTop: 0 }}>{offline
      ? t('The AI could not be reached, so this was written from your profile. Correct it or add to it.')
      : t('Written from your profile and what you told your coaches. Correct it or add to it: your structural balance is built from this text.')}</p>
    <label className="vh" htmlFor="pb-text">{t('Your training, as the AI sees it')}</label>
    <textarea id="pb-text" className="input pb-text" rows={7} maxLength={TEXT_MAX} value={text} onChange={e => setText(e.target.value)}
      placeholder={t('e.g. I do powerlifting three times a week and have a meet in March. My lower back gets sore.')} />
    <div className="small dim" style={{ textAlign: 'end', marginTop: 4 }}>{text.length}/{TEXT_MAX}</div>
    <p className="small dim">{t('The AI only chooses which lifts to compare. Every target comes from the published tables (Poliquin, Thibaudeau, ATG).')}</p>
    <div className="pb-actions">
      <Button variant="ghost" icon="repeat" onClick={read}>{t('Read again')}</Button>
      <Button variant="primary" icon="sparkles" disabled={!text.trim()} onClick={build}>{t('Create my balance')}</Button>
    </div>
  </div>
}

/** Opens the dialog: a sheet over the current screen. */
export function openPersonalBalance() {
  useUI.getState().openSheet(close => <Dialog close={close} />)
}
