// @vitest-environment happy-dom
// The avatar that opens You took over the Profile tab's connection dot (#369, #330): with the
// banner switched off in Settings, a stuck sync still has to show somewhere, and the button that
// leads to Settings is where it is looked for.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import YouButton from './YouButton.jsx'
import { DEF, useStore } from '../store/useStore.js'

const go = vi.hoisted(() => ({ to: null }))
vi.mock('react-router-dom', () => ({ useNavigate: () => to => { go.to = to } }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalS, originalUser, originalSync

beforeEach(() => {
  const store = useStore.getState()
  originalS = store.S; originalUser = store.user; originalSync = store.sync
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: { id: 1, name: 'élise' } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  go.to = null
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: originalS, user: originalUser, sync: originalSync })
})

const btn = () => host.querySelector('.you-btn')

describe('the You button', () => {
  it('shows the first letter of the name and opens the profile', () => {
    act(() => { root.render(<YouButton />) })
    expect(btn().textContent).toBe('É')
    expect(btn().getAttribute('aria-label')).toBe('You')
    act(() => { btn().click() })
    expect(go.to).toBe('/profile')
  })

  it('draws a figure when there is no name to take a letter from', () => {
    useStore.setState({ user: null })
    act(() => { root.render(<YouButton />) })
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('person')
  })

  it('carries the connection dot only while the banner is switched off', () => {
    useStore.setState({ sync: { status: 'error', lastError: { status: 502 }, pending: true } })
    act(() => { root.render(<YouButton />) })
    expect(btn().querySelector('.tab-dot')).toBeNull()
    act(() => { useStore.getState().update(s => { s.connStatus = false }, false) })
    expect(btn().querySelector('.tab-dot')).not.toBeNull()
    expect(btn().getAttribute('aria-label')).toBe('You, Connection problem')
    act(() => { useStore.setState({ sync: { status: 'ok', lastError: null, pending: false } }) })
    expect(btn().querySelector('.tab-dot')).toBeNull()
    expect(btn().getAttribute('aria-label')).toBe('You')
  })
})
