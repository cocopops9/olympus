#!/usr/bin/env node
// Writes the names and descriptions the phone's widget picker shows for the Telos home-screen
// widgets (android res/values*/widget_strings.xml), in every language the app speaks, from the
// app's own locale packs. One source for the words, so the picker and Settings → Widgets agree.
//
//   node scripts/android-widget-strings.mjs           write them
//   node scripts/android-widget-strings.mjs --check   fail if a file is missing or out of date
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const localesDir = join(root, 'src', 'locales')
const resDir = join(root, 'android', 'app', 'src', 'main', 'res')

// kind → [picker name, description], the English source keys (components/WidgetsSettings.jsx).
export const WIDGET_STRINGS = {
  today: ['Today', 'What to train today, and one tap to start it.'],
  week: ['This week', 'The days done and the ones still to come.'],
  streak: ['Week streak', 'Weeks in a row, and this week toward keeping it.'],
  recovery: ['Recovery', 'How ready you are, which muscles are fresh.'],
  weight: ['Body weight', 'The last weigh-in, the week and the trend.'],
  rest: ['Rest timer', 'Your rest counting down live during a workout.'],
}

// The app's locale name → Android's resource qualifier.
const qualifier = lang => (lang === 'en' ? 'values' : 'values-' + lang.replace(/^([a-z]+)-([A-Z]+)$/, '$1-r$2'))

// Android string resources: escape what aapt reads specially.
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/^@/, '\\@').replace(/^\?/, '\\?')

const xml = dict => {
  const tr = k => (dict && typeof dict[k] === 'string' && dict[k].trim() ? dict[k] : k)
  const lines = Object.entries(WIDGET_STRINGS).flatMap(([kind, [name, desc]]) => [
    `    <string name="widget_${kind}_label">${esc(tr(name))}</string>`,
    `    <string name="widget_${kind}_desc">${esc(tr(desc))}</string>`,
  ])
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- Written by scripts/android-widget-strings.mjs from src/locales: edit the locale packs, not this file. -->\n<resources>\n${lines.join('\n')}\n</resources>\n`
}

const packs = [['en', null]]
for (const f of readdirSync(localesDir).filter(f => f.endsWith('.js')).sort()) {
  const { default: dict } = await import(pathToFileURL(join(localesDir, f)).href)
  packs.push([f.replace(/\.js$/, ''), dict])
}

const check = process.argv.includes('--check')
let stale = 0
for (const [lang, dict] of packs) {
  const dir = join(resDir, qualifier(lang))
  const file = join(dir, 'widget_strings.xml')
  const want = xml(dict)
  if (check) {
    if (!existsSync(file) || readFileSync(file, 'utf8') !== want) { console.error(`out of date: ${file}`); stale++ }
    continue
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, want)
}
if (check) {
  if (stale) { console.error('Run node scripts/android-widget-strings.mjs'); process.exit(1) }
  console.log(`${packs.length} widget string files up to date.`)
} else console.log(`${packs.length} widget string files written.`)
