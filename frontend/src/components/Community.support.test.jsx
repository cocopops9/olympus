// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SupportSheet } from './Community.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Olympus: Contact support (POST /api/support in supabase/functions/olympus/core.js). The
   request goes the way feedback goes, so the sheet only has to send the right body and say
   clearly when the server refuses it. */
const mocks = vi.hoisted(() => {
  const state = { answer: null, calls: [] }
  state.toast = vi.fn()
  state.track = vi.fn()
  state.api = vi.fn(async (path, init) => {
    state.calls.push({ path, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (state.answer instanceof Error) throw state.answer
    return state.answer ?? { ok: true }
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: {}, user: { id: 'u1', name: 'Ana' }, update: () => {} })
  const useStore = selector => selector ? selector(snap()) : snap()
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: () => ({}) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({ api: (...a) => mocks.api(...a) }))
vi.mock('../lib/telemetry.js', () => ({ track: (...a) => mocks.track(...a), startTelemetry: () => {}, stopTelemetry: () => {} }))
vi.mock('../lib/referral.js', () => ({ fetchReferral: async () => ({}), shareInvite: async () => 'failed' }))
vi.mock('./Medals.jsx', () => ({ bumpMedal: () => {} }))

const fail = (status, data) => Object.assign(new Error(data?.error || 'HTTP ' + status), { status, data })
const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const sendButton = host => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Send')
const topic = (host, label) => [...host.querySelectorAll('[role="radio"]')].find(b => b.textContent.includes(label))

beforeEach(() => { mocks.answer = null; mocks.calls.length = 0; mocks.toast.mockClear(); mocks.track.mockClear() })
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('SupportSheet', () => {
  it('needs a message, then sends the topic, the message and the typed address', async () => {
    const close = vi.fn()
    const host = mount(<SupportSheet close={close} />)
    expect(sendButton(host).disabled).toBe(true)
    click(topic(host, 'Account and sign-in'))
    expect(topic(host, 'Account and sign-in').getAttribute('aria-checked')).toBe('true')
    type(host.querySelector('textarea'), '  I cannot sign in  ')
    type(host.querySelector('input[type="email"]'), ' me@example.com ')
    click(sendButton(host)); await settle()
    expect(mocks.calls).toHaveLength(1)
    expect(mocks.calls[0].path).toBe('/api/support')
    expect(mocks.calls[0].body).toMatchObject({ topic: 'account', text: 'I cannot sign in', email: 'me@example.com' })
    expect(mocks.track).toHaveBeenCalledWith('support.send')
    expect(close).toHaveBeenCalled()
  })

  it('does not send an address that is not one', () => {
    const host = mount(<SupportSheet close={() => {}} />)
    type(host.querySelector('textarea'), 'Help')
    type(host.querySelector('input[type="email"]'), 'nope')
    expect(sendButton(host).disabled).toBe(true)
    expect(host.textContent).toContain('That is not an e-mail address.')
  })

  it('says so when the daily allowance is used up, and stays open', async () => {
    mocks.answer = fail(429, { code: 'support-limit' })
    const close = vi.fn()
    const host = mount(<SupportSheet close={close} />)
    type(host.querySelector('textarea'), 'Help')
    click(sendButton(host)); await settle()
    expect(host.querySelector('[role="alert"]').textContent).toBe('You have sent a lot of requests today. Try again tomorrow.')
    expect(close).not.toHaveBeenCalled()
  })
})
