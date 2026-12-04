import { describe, it, expect } from 'vitest'
import { RELEASES_PAGE, UPDATES_ON } from './update.js'
import { UPDATE_REPO, UPDATE_TAG } from './app-info.js'

// Olympus checks its own releases (the "android" release the APK workflow publishes), never
// upstream openGym's: an openGym APK is a different app with a different id.
describe('the updater looks at Telos only', () => {
  it('points at the Telos release of this repository, never its latest (that is Olympus)', () => {
    expect(UPDATES_ON).toBe(true)
    expect(UPDATE_REPO).toBe('cocopops9/olympus')
    expect(UPDATE_TAG).toBe('telos-android')
    expect(RELEASES_PAGE).toBe('https://github.com/cocopops9/olympus/releases/tag/telos-android')
    expect(RELEASES_PAGE).not.toMatch(/latest/)
    expect(UPDATE_REPO).not.toMatch(/opengym/i)
  })
})
