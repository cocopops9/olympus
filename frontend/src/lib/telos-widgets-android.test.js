// The Telos home-screen widgets' Android side (android/app/src/main): every widget is registered
// with the launcher, has its info, layout, preview and picker words, and every resource the Java
// names exists. The APK build would catch a missing one too, but only on CI, minutes later.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { WIDGET_KINDS } from './widgets.js'

const main = join(__dirname, '..', '..', 'android', 'app', 'src', 'main')
const res = join(main, 'res')
const java = join(main, 'java', 'app', 'olympus', 'gym')
const read = p => readFileSync(p, 'utf8')
const PROVIDERS = { today: 'TodayWidget', week: 'WeekWidget', streak: 'StreakWidget', recovery: 'RecoveryWidget', weight: 'WeightWidget', rest: 'RestWidget' }

describe('Android widgets', () => {
  const manifest = read(join(main, 'AndroidManifest.xml'))

  it('registers each of the six with the launcher', () => {
    expect(Object.keys(PROVIDERS)).toEqual(WIDGET_KINDS)
    for (const [kind, cls] of Object.entries(PROVIDERS)) {
      expect(manifest, cls).toContain(`android:name=".${cls}"`)
      expect(manifest, kind).toContain(`@xml/widget_${kind}_info`)
      expect(existsSync(join(java, cls + '.java')), cls).toBe(true)
      expect(read(join(java, cls + '.java'))).toContain(`return "${kind}"`)
      const info = read(join(res, 'xml', `widget_${kind}_info.xml`))
      for (const ref of info.matchAll(/@(layout|drawable|string)\/(\w+)/g)) {
        const [, type, name] = ref
        const found = type === 'string'
          ? read(join(res, 'values', 'widget_strings.xml')).includes(`name="${name}"`)
          : readdirSync(join(res, type === 'drawable' ? 'drawable-nodpi' : type)).some(f => f.startsWith(name + '.'))
        expect(found, `${kind}: @${type}/${name}`).toBe(true)
      }
    }
    expect(manifest).toContain('android:name=".WidgetRefreshReceiver"')
  })

  it('names only resources that exist', () => {
    const src = ['TelosWidgets.java', 'WidgetsPlugin.java'].map(f => read(join(java, f))).join('\n')
    const layouts = readdirSync(join(res, 'layout')).map(f => read(join(res, 'layout', f))).join('\n')
    const drawables = new Set(readdirSync(join(res, 'drawable')).concat(readdirSync(join(res, 'drawable-nodpi'))).map(f => f.replace(/\..*$/, '')))
    const colors = read(join(res, 'values', 'widget_colors.xml'))
    for (const [, id] of src.matchAll(/R\.id\.(\w+)/g)) expect(layouts, `R.id.${id}`).toContain(`@+id/${id}"`)
    for (const [, l] of src.matchAll(/R\.layout\.(\w+)/g)) expect(existsSync(join(res, 'layout', l + '.xml')), `R.layout.${l}`).toBe(true)
    for (const [, d] of src.matchAll(/R\.drawable\.(\w+)/g)) expect(drawables.has(d), `R.drawable.${d}`).toBe(true)
    for (const [, c] of src.matchAll(/R\.color\.(\w+)/g)) expect(colors, `R.color.${c}`).toContain(`name="${c}"`)
  })

  // A widget is drawn by the launcher, which inflates only the classes Android marks @RemoteView.
  // One other tag (a plain <View> spacer was the first) and the phone shows "Can't load widget",
  // or nothing at all, for every widget using that layout. Build 2 shipped with exactly that.
  it('uses only views a launcher may draw', () => {
    const ALLOWED = new Set(['FrameLayout', 'LinearLayout', 'RelativeLayout', 'GridLayout', 'AnalogClock', 'Button',
      'Chronometer', 'ImageButton', 'ImageView', 'ProgressBar', 'TextView', 'ViewFlipper', 'ListView', 'GridView',
      'StackView', 'AdapterViewFlipper', 'ViewStub', 'merge', 'include'])
    for (const f of readdirSync(join(res, 'layout')).filter(f => f.startsWith('widget_'))) {
      for (const [, tag] of read(join(res, 'layout', f)).matchAll(/<([A-Za-z][\w.]*)[\s/>]/g)) {
        expect(ALLOWED.has(tag), `${f}: <${tag}>`).toBe(true)
      }
    }
  })

  it('gives every light colour a dark one', () => {
    const names = s => [...s.matchAll(/<color name="(\w+)"/g)].map(m => m[1]).sort()
    expect(names(read(join(res, 'values-night', 'widget_colors.xml')))).toEqual(names(read(join(res, 'values', 'widget_colors.xml'))))
  })

  it('lets MainActivity hand a widget tap to the page', () => {
    const activity = read(join(java, 'MainActivity.java'))
    expect(activity).toContain('registerPlugin(WidgetsPlugin.class)')
    expect(activity).toContain('onNewIntent')
  })
})
