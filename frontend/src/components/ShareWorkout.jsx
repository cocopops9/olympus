// Olympus: a finished workout as a picture for Instagram, previewed before it goes anywhere
// (lib/workout-card.js lays it out and paints it). One sheet for every way in: the finish screen,
// the workout's details and the story medals.
//
// The Android app opens Instagram's story or post editor itself, with the picture drawn for that
// shape: from the system share sheet either shape can go to either editor, and then has to be
// resized by hand. "Other apps" keeps the share sheet for everything else.
//
// Instagram takes a picture from another app but no link with it: the only tappable link in a
// story is its own Link sticker, which the person adds. So the way to the install page travels
// three ways: printed on the picture with a QR code, on the clipboard ready for the sticker, and
// as the message's text for the apps that do keep it (WhatsApp, Telegram, mail).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { MOBILE, isAndroid, shareExportBlob, shareToInstagram } from '../lib/mobile.js'
import { copyText } from '../lib/clipboard.js'
import { atticMonthFor } from '../lib/greek-months.js'
import { nameOfEntry } from '../lib/auto-post.js'
import { volumeOfWorkout, workoutDay } from '../lib/history.js'
import { renderQrToCanvas } from '../lib/qr.js'
import { speedUnitOf } from '../lib/speed.js'
import { todayISO } from '../lib/format.js'
import { workoutCardModel, layoutWorkoutCard, drawWorkoutCard, viewAspect, CARD_FONT, INSTALL_LABEL, INSTALL_URL } from '../lib/workout-card.js'
import { sceneFor } from './GreekMonth.jsx'
import { bumpMedal } from './Medals.jsx'
import { Button, Row, Segmented, Switch } from './ui.jsx'
import logoUrl from '../assets/logo.png'

export const shareWorkoutSheet = w => useUI.getState().openSheet(close => <ShareWorkout w={w} close={close} />)

function ShareWorkout({ w, close }) {
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const [format, setFormat] = useState('story')
  const withMap = st.shareMap !== false
  const model = useMemo(() => workoutCardModel({ ...w, vol: volumeOfWorkout(w, st) }, { unit: st.unit, nameOf: nameOfEntry, speedUnit: speedUnitOf(st) }),
    [w, st.unit, st.bodyweight, st.barLog, st.barWeights])
  // The last picture stays up while the next one is drawn, so a toggle never blanks the sheet;
  // it cannot be shared meanwhile, being the wrong one.
  const [img, setImg] = useState(null)
  const [busy, setBusy] = useState(false)
  const shown = useRef(null)
  const [android, setAndroid] = useState(false)
  useEffect(() => { isAndroid().then(setAndroid) }, [])
  useEffect(() => {
    let alive = true
    setImg(prev => prev && { ...prev, blob: null, failed: false })
    workoutCardImage(model, { format, map: withMap, body: st.body, day: workoutDay(w) })
      .then(blob => {
        if (!alive) return
        if (!blob) throw new Error('no picture')
        if (shown.current) URL.revokeObjectURL(shown.current)
        shown.current = URL.createObjectURL(blob)
        setImg({ blob, url: shown.current })
      })
      .catch(() => { if (alive) setImg({ failed: true }) })
    return () => { alive = false }
  }, [model, format, withMap, st.body])
  useEffect(() => () => { if (shown.current) URL.revokeObjectURL(shown.current) }, [])

  const copyLink = async () => toast(await copyText(INSTALL_URL) ? t('Copied') : t('Could not copy'))
  const share = async ({ instagram = false } = {}) => {
    setBusy(true)
    // Not awaited: the browser's share sheet has to open within the tap that asked for it.
    copyText(INSTALL_URL)
    const name = 'olympus-workout-' + (workoutDay(w) || todayISO()) + '.png'
    let how = null
    if (instagram) {
      // No Instagram on this phone: the share sheet below is the way.
      how = await shareToInstagram(img.blob, name, { story: format === 'story' }).then(() => 'shared', () => null)
    }
    how = how || await sharePicture(img.blob, name)
    setBusy(false)
    if (how === 'cancelled') return
    if (how === 'failed') { toast(t('Could not share the image.')); return }
    bumpMedal('stories')
    toast(how === 'saved' ? t('Image saved') : t('Shared!'))
    close()
  }
  return <>
    <h3>{t('Share workout')}</h3>
    <Segmented className="share-format" value={format} onChange={setFormat}
      options={[{ value: 'story', label: t('Story') }, { value: 'post', label: t('Post') }]} />
    <div className="share-card">
      {img?.url
        ? <img src={img.url} alt={t('Preview of the image to share')} />
        : <div className={'share-card-ph small muted ' + format} aria-hidden={!img?.failed}>{img?.failed ? t('Could not create the image') : null}</div>}
    </div>
    <div className="sect-b" style={{ marginBottom: 12 }}>
      {model.levels && <Row icon="figureStrength" iconTint="var(--acc)" title={t('Muscle map')} subtitle={t('Show which muscles this workout trained.')}>
        <Switch checked={withMap} aria-label={t('Muscle map')} onChange={v => update(s => { s.shareMap = v })} />
      </Row>}
      <Row icon="link" iconTint="var(--acc)" title={t('Install link')} subtitle={INSTALL_LABEL}>
        <Button size="sm" variant="tinted" icon="copy" onClick={copyLink}>{t('Copy')}</Button>
      </Row>
    </div>
    <p className="small muted share-hint">{format === 'story'
      ? t('The link is copied when you share. To make it tappable in your story, add Instagram’s Link sticker and paste it.')
      : t('Links in Instagram posts can’t be tapped: people reach the app from the address and the QR code on the picture.')}</p>
    {android
      ? <>
        <Button variant="primary" icon="camera" disabled={!img?.blob || busy} onClick={() => share({ instagram: true })}>
          {format === 'story' ? t('Open in Instagram Stories') : t('Post on Instagram')}
        </Button>
        <div style={{ height: 8 }} />
        <Button icon="share" disabled={!img?.blob || busy} onClick={() => share()}>{t('Other apps')}</Button>
      </>
      : <Button variant="primary" icon="share" disabled={!img?.blob || busy} onClick={() => share()}>{t('Share')}</Button>}
  </>
}

const loadImage = src => new Promise(resolve => {
  if (!src) { resolve(null); return }
  const image = new Image()
  image.onload = () => resolve(image)
  image.onerror = () => resolve(null)
  image.src = src
})
async function installQr() {
  const canvas = document.createElement('canvas')
  return await renderQrToCanvas(canvas, INSTALL_URL) ? canvas : null
}
async function workoutCardImage(model, { format, map, body, day }) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const month = (day ? new Date(day + 'T12:00') : new Date()).getMonth()
  const [logo, frieze, qr, geometry] = await Promise.all([
    loadImage(logoUrl),
    loadImage(sceneFor(atticMonthFor(month)?.art)),
    installQr(),
    // The body geometry is ~90 KB and lazy everywhere else too (components/BodyMap.jsx).
    map && model.levels ? import('../lib/body-paths.js').then(m => m.default) : null,
  ])
  const shape = geometry && (geometry[body] || geometry.male)
  const measure = (text, weight, size) => { ctx.font = `${weight} ${size}px ${CARD_FONT}`; return ctx.measureText(text).width }
  const layout = layoutWorkoutCard(model, { measure, format, rtl: document.documentElement.dir === 'rtl', map: shape ? { aspect: viewAspect(shape.front) } : null })
  canvas.width = layout.width
  canvas.height = layout.height
  drawWorkoutCard(ctx, layout, { images: { logo, frieze, qr }, map: shape ? { body: shape, levels: model.levels } : null })
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
}

// The phone app goes through the OS share sheet the way a backup does; a browser that can share
// files (most phones) opens its own; anything else saves the picture as a download. Resolves to
// 'shared', 'cancelled', 'saved' or 'failed'.
async function sharePicture(blob, name) {
  const text = t('Train with me on Olympus') + ': ' + INSTALL_URL
  const outcome = e => (e?.name === 'AbortError' || /cancel/i.test(String(e?.message || e)) ? 'cancelled' : 'failed')
  if (MOBILE) {
    try { await shareExportBlob(blob, name, { text }); return 'shared' } catch (e) {
      // The app's web build (iPhone) has no native files: the browser's own sharing below.
      if (outcome(e) === 'cancelled') return 'cancelled'
    }
  }
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return 'shared' } catch (e) { return outcome(e) }
  }
  try {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    return 'saved'
  } catch { return 'failed' }
}
