// Telos is its own app, beside Olympus: its own id, its own release, its own backup folder. Each of
// these pointing back at Olympus would make the two apps step on each other (an update offered to
// the wrong app, backups pruned by the other), so they are pinned here.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UPDATE_TAG } from './app-info.js'
import { AUTO_BACKUP_DIR } from './mobile.js'
import { APK_URL } from './referral.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('Telos is its own app', () => {
  it('has its own application id on Android and iOS', () => {
    expect(read('../../android/app/build.gradle')).toMatch(/applicationId "app\.telos\.gym"/)
    expect(JSON.parse(read('../../capacitor.config.json')).appId).toBe('app.telos.gym')
    expect(read('../../ios/App/App.xcodeproj/project.pbxproj')).not.toMatch(/PRODUCT_BUNDLE_IDENTIFIER = app\.olympus\.gym;/)
  })

  it('updates from its own release, never the repository latest (Olympus)', () => {
    expect(UPDATE_TAG).toBe('telos-android')
    expect(APK_URL).toMatch(/\/releases\/download\/telos-android\/telos\.apk$/)
    const wf = read('../../../.github/workflows/telos-apk.yml')
    expect(wf).toMatch(/--latest=false/)
    expect(wf).not.toMatch(/--latest(\s|$)/m)
  })

  it('keeps its backups in its own folder', () => {
    expect(AUTO_BACKUP_DIR).toBe('Telos')
  })
})
