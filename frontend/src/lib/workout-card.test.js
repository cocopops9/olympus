import { describe, expect, it } from 'vitest'
import { workoutCardModel, layoutWorkoutCard, wrapText, parseColor, mixColor, mapColors, viewAspect, CARD_FORMATS, CARD_WIDTH, INSTALL_LABEL, INSTALL_URL, MAX_LINES, MAX_LINES_WITH_MAP } from './workout-card.js'
import { fmtDate } from './format.js'

// #453: a finished workout shared as a picture. A fake measure stands in for the canvas — every
// character is half its font size wide — so the layout can be checked without one.
const measure = (text, weight, size) => String(text).length * size * 0.5

describe('workoutCardModel', () => {
  const names = { bench: 'barbell bench press', curl: 'dumbbell curl', lunge: 'dumbbell lunge' }
  const nameOf = e => names[e.id] || e.id
  const w = {
    id: 'w1', d: '2026-09-03', start: 0, end: 58 * 60000, name: 'Push', vol: 1790,
    prs: ['curl', 'bench', 'curl'],
    entries: [
      { id: 'bench', target: { mode: 'reps' }, sets: [
        { w: 40, r: 8, done: true, phase: 'warmup' },
        { w: 60, r: 8, done: true },
        { w: 60, r: 6, done: true },
        { w: 60, r: 8, done: false },
      ] },
      { id: 'curl', target: { mode: 'reps' }, sets: [{ w: 12, r: 10, done: true }] },
      { id: 'lunge', target: { mode: 'reps', side: true }, sets: [
        { w: 10, r: 16, done: true, sides: { L: { w: 10, r: 8, done: true }, R: { w: 10, r: 8, done: true } } },
      ] },
    ],
  }

  const stat = m => m.stats.map(s => s.label + ' ' + s.value)

  it('says the name, the dated day, duration, work sets and volume', () => {
    const m = workoutCardModel(w, { unit: 'kg', nameOf })
    expect(m.title).toBe('Push')
    expect(m.date).toBe(fmtDate('2026-09-03', true, true))
    // 2 bench work sets (the warm-up and the unticked set are not counted), 1 curl, and the
    // per-side lunge set once per side.
    expect(stat(m)).toEqual(['Duration 58 min', 'Sets 5', 'Volume 1,790 kg'])
  })

  it('gives each exercise one line with its best work set, new bests first', () => {
    const late = { ...w, prs: ['curl'] }
    expect(workoutCardModel(late, { unit: 'kg', nameOf }).lines).toEqual([
      { name: 'Dumbbell Curl', set: '12 kg × 10', record: true },
      { name: 'Barbell Bench Press', set: '60 kg × 8', record: false },
      { name: 'Dumbbell Lunge', set: expect.any(String), record: false },
    ])
  })

  it('names the heaviest set, never a warm-up or an unticked one, and leaves the effort marks out', () => {
    const one = sets => workoutCardModel({ ...w, prs: [], entries: [{ id: 'bench', target: { mode: 'reps' }, sets }] }, { unit: 'kg', nameOf }).lines
    expect(one([
      { w: 100, r: 3, done: true, phase: 'warmup' }, { w: 110, r: 1, done: false },
      { w: 60, r: 12, done: true }, { w: 80, r: 5, done: true, rir: 1 }, { w: 80, r: 6, done: true, rir: 0, failure: true },
    ])[0].set).toBe('80 kg × 6')
    expect(one([{ w: 60, r: 8, done: false }])).toEqual([])
  })

  it('names a run by its time, and says nothing of a volume it does not have', () => {
    const m = workoutCardModel({ ...w, vol: 0, prs: [], entries: [{ id: 'run', target: { mode: 'cardio' }, sets: [{ min: 45, speed: 9.5, done: true }] }] }, { unit: 'kg', nameOf, speedUnit: 'kmh' })
    expect(m.lines[0].set).toMatch(/^45 min/)
    expect(stat(m).join()).not.toContain('Volume')
  })

  it('leaves out a duration it does not know and works the volume out when none was saved', () => {
    const imported = { ...w, start: undefined, end: undefined, vol: undefined, prs: undefined }
    const m = workoutCardModel(imported, { unit: 'lb', nameOf })
    // 60×8 + 60×6 bench, 12×10 curl, 10×8 a side on the lunge; the warm-up adds nothing.
    expect(stat(m)).toEqual(['Sets 5', 'Volume 1,120 lb'])
    expect(m.lines.some(l => l.record)).toBe(false)
  })

  it('carries the session\'s muscle map, shaded against its own hardest-worked muscle', () => {
    const bench = { ...w, entries: [{ id: '0025', target: { mode: 'reps' }, sets: [
      { w: 40, r: 8, done: true, phase: 'warmup' }, { w: 60, r: 8, done: true }, { w: 60, r: 8, done: false },
    ] }] }
    const { levels } = workoutCardModel(bench, { unit: 'kg', nameOf })
    expect(levels.chest).toBe(4)
    expect(levels.triceps).toBeGreaterThan(0)
    expect(levels.quadriceps).toBe(0)
  })

  it('has no muscle map when no set reached a muscle the map shows', () => {
    expect(workoutCardModel(w, { unit: 'kg', nameOf }).levels).toBeNull()
  })
})

describe('wrapText', () => {
  const width = 100
  const m = s => s.length * 10

  it('keeps a line that fits as it is', () => {
    expect(wrapText('Leg day', width, m, 2)).toEqual(['Leg day'])
  })

  it('wraps at words and cuts the last line with an ellipsis when it runs out of lines', () => {
    const lines = wrapText('upper body strength and conditioning', width, m, 2)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('upper body')
    expect(lines[1].endsWith('…')).toBe(true)
    for (const line of lines) expect(m(line)).toBeLessThanOrEqual(width)
  })

  it('cuts a single word wider than the line instead of overflowing', () => {
    const [line] = wrapText('Oberkörpertrainingseinheit', width, m, 1)
    expect(line.endsWith('…')).toBe(true)
    expect(m(line)).toBeLessThanOrEqual(width)
  })
})

describe('layoutWorkoutCard', () => {
  const line = (i, record = false) => ({ name: 'Lift ' + i, set: '60 kg × 8', record })
  const model = {
    title: 'Push', date: 'Thu, 3 Sep 2026',
    stats: [{ label: 'Duration', value: '58 min' }, { label: 'Sets', value: '5' }, { label: 'Volume', value: '1,790 kg' }],
    lines: [line(0, true), ...Array.from({ length: 11 }, (_, i) => line(i + 1))],
    levels: { chest: 4 },
  }
  const long = {
    ...model,
    title: 'A very long routine name that will never fit on one line of the card at all',
    stats: [...model.stats.slice(0, 2), { label: 'Volume', value: '123,456,789.5 kg' }],
    lines: model.lines.map(l => ({ ...l, name: 'an exercise with a name far too long to fit on one line of the card' })),
  }
  const map = { aspect: 1280 / 727 }
  const texts = layout => layout.items.filter(i => i.kind === 'text').map(i => i.text)
  const kinds = (layout, kind) => layout.items.filter(i => i.kind === kind)
  // The left and right edges a text item covers: its x is the edge it is anchored at.
  const span = (layout, i) => { const w = measure(i.text, i.weight, i.size); return layout.rtl ? [i.x - w, i.x] : [i.x, i.x + w] }
  const every = fn => {
    for (const format of Object.keys(CARD_FORMATS)) for (const m of [model, long, { ...model, lines: [] }]) for (const mp of [map, null]) for (const rtl of [false, true]) {
      fn(layoutWorkoutCard(m, { measure, format, map: mp, rtl }), format)
    }
  }

  it('is the size Instagram takes: 9:16 for a story, 4:5 for a post', () => {
    const size = format => { const l = layoutWorkoutCard(model, { measure, format }); return [l.width, l.height] }
    expect(size('story')).toEqual([CARD_WIDTH, 1920])
    expect(size('post')).toEqual([CARD_WIDTH, 1350])
  })

  it('always carries the install address and a QR code of whole pixels a camera can read', () => {
    expect(INSTALL_URL).toContain(INSTALL_LABEL)
    every(layout => {
      expect(texts(layout)).toContain(INSTALL_LABEL)
      const [qr] = kinds(layout, 'qr')
      // 29 modules (version 3) and the 2-module margin on each side, at 6 px each.
      expect(Math.floor(qr.size / 33)).toBeGreaterThanOrEqual(6)
    })
  })

  it('keeps everything that has to be read clear of what Instagram draws over a story', () => {
    every((layout, format) => {
      const { top, bottom, height } = CARD_FORMATS[format]
      for (const i of layout.items.filter(i => ['text', 'qr', 'panel', 'map', 'trophy'].includes(i.kind))) {
        const y0 = i.kind === 'text' ? i.y - i.size : i.y
        const y1 = i.kind === 'text' ? i.y : i.y + (i.h || i.size)
        expect(y0, i.text || i.kind).toBeGreaterThanOrEqual(top)
        expect(y1, i.text || i.kind).toBeLessThanOrEqual(height - bottom)
      }
    })
  })

  it('keeps every line inside the card, and the title, bodies and lines above the install panel', () => {
    every(layout => {
      const [panel] = kinds(layout, 'panel')
      for (const i of kinds(layout, 'text')) {
        const [x0, x1] = span(layout, i)
        expect(x0, i.text).toBeGreaterThanOrEqual(0)
        expect(x1, i.text).toBeLessThanOrEqual(layout.width)
        if (i.color !== 'onAcc') expect(i.y, i.text).toBeLessThan(panel.y)
      }
      for (const m of kinds(layout, 'map')) expect(m.y + m.h).toBeLessThan(panel.y)
    })
  })

  it('never runs a number into the bodies beside it, or an exercise into its set', () => {
    for (const format of Object.keys(CARD_FORMATS)) {
      const layout = layoutWorkoutCard(long, { measure, format, map })
      const value = kinds(layout, 'text').find(i => i.text === '123,456,789.5 kg')
      expect(span(layout, value)[1]).toBeLessThan(kinds(layout, 'map')[0].x)
      const row = kinds(layout, 'text').filter(i => i.y === kinds(layout, 'text').find(j => j.text === '60 kg × 8').y).map(i => span(layout, i)).sort((a, b) => a[0] - b[0])
      expect(row).toHaveLength(2)
      expect(row[0][1]).toBeLessThan(row[1][0])
    }
  })

  it('draws the front and back of the body only when asked and when a muscle was worked', () => {
    const maps = kinds(layoutWorkoutCard(model, { measure, map }), 'map')
    expect(maps.map(m => m.view)).toEqual(['front', 'back'])
    expect(maps[0].h / maps[0].w).toBeCloseTo(map.aspect)
    expect(kinds(layoutWorkoutCard(model, { measure }), 'map')).toHaveLength(0)
    expect(kinds(layoutWorkoutCard({ ...model, levels: null }, { measure, map }), 'map')).toHaveLength(0)
  })

  it('lists fewer exercises beside the bodies than without them, with a trophy on a new best', () => {
    const rows = o => kinds(layoutWorkoutCard(model, { measure, ...o }), 'rule').length
    expect(rows({ map })).toBe(MAX_LINES_WITH_MAP)
    expect(rows({})).toBe(MAX_LINES)
    expect(kinds(layoutWorkoutCard(model, { measure, map }), 'trophy')).toHaveLength(1)
  })

  it('mirrors for a right-to-left language', () => {
    const ltr = layoutWorkoutCard(model, { measure, map })
    const rtl = layoutWorkoutCard(model, { measure, map, rtl: true })
    const title = l => l.items.find(i => i.text === 'Push')
    expect(title(rtl).x).toBe(rtl.width - title(ltr).x)
    const box = (l, kind) => kinds(l, kind)[0]
    expect(box(rtl, 'qr').x + box(rtl, 'qr').size).toBe(rtl.width - box(ltr, 'qr').x)
    expect(box(rtl, 'map').x + box(rtl, 'map').w).toBeCloseTo(rtl.width - box(ltr, 'map').x)
  })
})

describe('card colours', () => {
  it('reads hex and rgb colours, and nothing else', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1])
    expect(parseColor('#30d158')).toEqual([48, 209, 88, 1])
    expect(parseColor('rgba(235,235,245,.6)')).toEqual([235, 235, 245, 0.6])
    expect(parseColor('rgb(10 20 30 / 50%)')).toEqual([10, 20, 30, 0.5])
    expect(parseColor('var(--acc)')).toBeNull()
  })

  it('mixes the way CSS color-mix(in srgb) does', () => {
    expect(mixColor('#ffffff', '#000000', 0.5)).toBe('rgb(128, 128, 128)')
    expect(mixColor('#30d158', '#1c1c1e', 1)).toBe('rgb(48, 209, 88)')
    // An unreadable colour falls back to the other one rather than to black.
    expect(mixColor('nonsense', '#1c1c1e', 0.5)).toBe('#1c1c1e')
  })

  it('shades the map from the surface towards the accent, five steps, as the app does', () => {
    const { sil, levels } = mapColors({ label: '#ffffff', surface: '#000000', acc: '#ff0000' })
    expect(sil).toBe('rgb(46, 46, 46)')
    expect(levels[0]).toBe('rgb(28, 28, 28)')
    expect(levels[4]).toBe('#ff0000')
    const reds = levels.slice(0, 4).map(c => parseColor(c)[0])
    expect([...reds].sort((a, b) => a - b)).toEqual(reds)
  })

  it('flattens a see-through label onto the surface first, as the light theme needs', () => {
    const { levels } = mapColors({ label: 'rgba(0,0,0,.5)', surface: '#ffffff', acc: '#0000ff' })
    // Half-black over white is mid-grey; 11 % of that over white.
    expect(levels[0]).toBe('rgb(241, 241, 241)')
  })

  it('reads a body view\'s height over its width from its viewBox', () => {
    expect(viewAspect({ vb: '0 95 727 1280' })).toBeCloseTo(1280 / 727)
    expect(viewAspect({})).toBeGreaterThan(1)
  })
})
