// @vitest-environment happy-dom
// The Coach (components/Hercules.jsx): one Coach since Telos, opened as a sheet (from You, Plan and
// the workout menu); the chat sends the conversation and shows the answer with the messages left today.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

const mocks = vi.hoisted(() => ({ status: { on: true, perDay: 20, left: 20 }, sent: [], coaches: [], answer: null, off: [] }))
vi.mock('../lib/hercules.js', async orig => ({
  ...(await orig()),
  herculesStatus: vi.fn(async coach => (mocks.off.includes(coach) ? { ...mocks.status, on: false } : mocks.status)),
  askHercules: vi.fn(async (list, coach = 'hercules') => {
    mocks.sent.push(list); mocks.coaches.push(coach)
    if (mocks.answer instanceof Error) throw mocks.answer
    return mocks.answer || { reply: 'Do **3 sets** of 8.\n\n- Rest 2 min\n- Add 2.5 kg', left: 19, perDay: 20 }
  }),
}))
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { herculesSheet, resetGreetingForTests, setCached } from './Hercules.jsx'
import { chatsOf } from '../lib/coach-memory.js'
import { saveChats, putChat, loadChats } from '../lib/hercules.js'

const roots = []
const flush = () => act(() => new Promise(r => setTimeout(r, 0)))
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(el))
  return host
}
function renderTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  return mount(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  mocks.status = { on: true, perDay: 20, left: 20 }; mocks.sent = []; mocks.coaches = []; mocks.off = []; mocks.answer = null
  localStorage.clear()
  resetGreetingForTests()
  useUI.setState({ sheets: [] })
  useStore.setState({ S: structuredClone(DEF), user: { id: 'u' + Math.random(), name: 'Ada' }, ready: true })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { roots.splice(0).forEach(r => r.unmount()) }) })

describe('Hercules', () => {
  it('sends a suggestion and shows the answer with its formatting and what is left', async () => {
    herculesSheet()
    const chat = renderTopSheet()
    await flush()
    expect(chat.textContent).toContain('Hi, I’m your coach.')
    act(() => chat.querySelector('.hc-sugg .chip').click())
    await flush(); await flush()
    expect(mocks.sent[0].at(-1)).toMatchObject({ role: 'user', content: 'Plan my training for next week' })
    expect(chat.querySelector('.hc-m.him strong').textContent).toBe('3 sets')
    expect(chat.querySelectorAll('.hc-m.him li')).toHaveLength(2)
    expect(chat.textContent).toContain('19 messages left today')
    // kept on the device for next time
    const kept = chatsOf(useStore.getState().user.id, 'team')
    expect(kept.chats).toHaveLength(1)
    expect(kept.chats[0].title).toBe('Plan my training for next week')
    expect(kept.chats[0].messages.map(m => m.role)).toEqual(['user', 'assistant'])
    // the answer keeps who gave it: Hercules and Athena share the conversations
    expect(kept.chats[0].messages[1].coach).toBe('hercules')
    // his answer comes with his avatar
    expect(chat.querySelector('.hc-row .hc-av')).not.toBeNull()
  })

  it('says so when the messages for today are used up', async () => {
    mocks.answer = Object.assign(new Error('limit'), { status: 429, data: { code: 'hercules-limit' } })
    useUI.getState().openSheet(close => null)
    const { herculesSheet } = await import('./Hercules.jsx')
    useUI.setState({ sheets: [] })
    herculesSheet()
    const chat = renderTopSheet()
    await flush()
    const box = chat.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    act(() => { setter.call(box, 'one more'); box.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => chat.querySelector('.hc-send').click())
    await flush(); await flush()
    expect(chat.querySelector('.hc-err').textContent).toContain('last message for today')
  })

  const type = (chat, text) => {
    const box = chat.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    act(() => { setter.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => chat.querySelector('.hc-send').click())
  }

  // Olympus: asked how an exercise is done, the answer shows its animation even when the model
  // wrote no show_exercise action (lib/exercise-ask.js), and keeps it when the chat is reopened.
  it('shows the demonstration of the exercise asked about, even without the coach\'s action', async () => {
    mocks.answer = { reply: 'Shoulders on the bench, drive through the heels.', left: 19, perDay: 20 }
    herculesSheet()
    const chat = renderTopSheet()
    await flush()
    type(chat, 'How do I do a hip thrust?'); await flush(); await flush()
    expect(chat.querySelector('.ex-demo')).not.toBeNull()
    expect(chat.querySelector('.ex-demo-n').textContent.toLowerCase()).toContain('hip thrust')
    const saved = loadChats(useStore.getState().user.id, 'hercules').chats[0].messages.at(-1)
    expect(saved.demo).toBe('2072')

    // A question that is not about technique shows none.
    type(chat, 'How much protein?'); await flush(); await flush()
    expect(chat.querySelectorAll('.ex-demo')).toHaveLength(1)
  })

  it('keeps several conversations: start a new one, go back to the first, delete one', async () => {
    herculesSheet()
    const chat = renderTopSheet()
    await flush()
    type(chat, 'How much protein?'); await flush(); await flush()
    const menuBtn = () => chat.querySelector('[aria-label="Conversations"]')
    act(() => menuBtn().click())
    expect(chat.querySelectorAll('.hc-conv')).toHaveLength(1)
    act(() => chat.querySelector('.hc-new').click())
    expect(chat.textContent).toContain('Hi, I’m your coach.')
    type(chat, 'Fix my deadlift'); await flush(); await flush()
    act(() => menuBtn().click())
    const titles = [...chat.querySelectorAll('.hc-conv-t')].map(e => e.textContent)
    expect(titles).toEqual(['Fix my deadlift', 'How much protein?'])
    act(() => chat.querySelectorAll('.hc-conv-open')[1].click())
    expect(chat.querySelector('.hc-m.me').textContent).toBe('How much protein?')
    act(() => menuBtn().click())
    act(() => chat.querySelector('.hc-conv [aria-label="Delete conversation"]').click())
    expect([...chat.querySelectorAll('.hc-conv-t')].map(e => e.textContent)).toEqual(['How much protein?'])
    const kept = chatsOf(useStore.getState().user.id, 'team')
    expect(kept.chats.map(c => c.title)).toEqual(['How much protein?'])
  })

  it('turns the one conversation older versions kept into the first of the list', async () => {
    const uid = useStore.getState().user.id
    localStorage.setItem('olympus_hercules_' + uid, JSON.stringify([{ role: 'user', content: 'Old question', ts: 1 }, { role: 'assistant', content: 'Old answer', ts: 2 }]))
    herculesSheet()
    const chat = renderTopSheet()
    await flush()
    expect(chat.querySelector('.hc-m.me').textContent).toBe('Old question')
    expect(chat.textContent).toContain('Old answer')
  })

  // Telos: one Coach (docs/dev/TELOS.md). A single pill for it, the App guide after it, the + for one
  // of your own; an Athena remembered from before the merge opens the Coach, who wears the mark.
  it('is one Coach: one pill, the guide after it, and an old Athena choice opens the Coach', async () => {
    const uid = useStore.getState().user.id
    localStorage.setItem('olympus_coach_last_' + uid, 'athena')
    herculesSheet()
    const chat = renderTopSheet()
    await flush(); await flush()
    expect([...chat.querySelectorAll('.hc-pill:not(.hc-add):not(.hc-guide)')].map(b => b.textContent)).toEqual(['Coach'])
    expect(chat.querySelector('.hc-pill.hc-guide').textContent).toBe('App guide')
    expect(chat.querySelector('.hc-name').textContent).toBe('Coach')
    expect(chat.querySelector('.hc-add').getAttribute('aria-label')).toBe('Add your own AI coach')
    type(chat, 'Question for the Coach'); await flush(); await flush()
    expect(mocks.coaches).toEqual(['hercules'])
    expect(chat.querySelector('.hc-av img')).toBeNull()
    expect(chat.querySelector('.hc-av .coach-mark')).not.toBeNull()
    expect([...chat.querySelectorAll('.hc-by')].map(e => e.textContent)).toEqual(['Coach'])
  })

  it('on a server with only the second model on, that model is the Coach', async () => {
    mocks.off = ['hercules']
    const uid = useStore.getState().user.id
    setCached(uid, 'hercules', { ...mocks.status, on: false })
    setCached(uid, 'athena', mocks.status)
    herculesSheet()
    const chat = renderTopSheet()
    await flush(); await flush()
    expect(chat.querySelector('.hc-name').textContent).toBe('Coach')
    expect([...chat.querySelectorAll('.hc-pill:not(.hc-add):not(.hc-guide)')].map(b => b.textContent)).toEqual(['Coach'])
    type(chat, 'Question'); await flush(); await flush()
    expect(mocks.coaches).toEqual(['athena'])
  })

  it('opens on the conversation it is given, the one the full screen was showing', async () => {
    const uid = useStore.getState().user.id
    let data = putChat({ current: null, chats: [] }, 'old', [{ role: 'user', content: 'Older question' }, { role: 'assistant', content: 'Older answer' }])
    data = putChat(data, 'new', [{ role: 'user', content: 'Newest question' }, { role: 'assistant', content: 'Newest answer' }])
    saveChats(uid, { ...data, current: 'new' })
    herculesSheet({ coach: 'hercules', chat: 'old' })
    const chat = renderTopSheet()
    await flush()
    expect(chat.textContent).toContain('Older question')
    expect(chat.textContent).not.toContain('Newest question')
  })

  describe('dragging the small window up makes it the full screen', () => {
    const touch = (el, type, y, x = 100) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      ev.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }]
      act(() => { el.dispatchEvent(ev) })
      return ev
    }
    // The real sheet host wraps the chat in .sheet with a .grab handle; the swipe listens there.
    const open = async () => {
      const uid = useStore.getState().user.id
      saveChats(uid, { ...putChat({ current: null, chats: [] }, 'c1', [{ role: 'user', content: 'Squat tips' }, { role: 'assistant', content: 'Brace.' }]), current: 'c1' })
      herculesSheet({ coach: 'athena' })
      const sheet = useUI.getState().sheets.at(-1)
      const host = mount(<div className="sheet"><div className="grab" />{sheet.render(() => {})}</div>)
      await flush()
      return host
    }
    const later = ms => act(() => new Promise(r => setTimeout(r, ms)))
    let before
    beforeEach(() => { before = window.location.hash; window.location.hash = '' })
    afterEach(() => { window.location.hash = before })

    it('from the header: a long pull goes to #/ai on the same coach and conversation', async () => {
      const host = await open()
      const head = host.querySelector('.hc-h')
      touch(head, 'touchstart', 400); touch(head, 'touchmove', 380)
      const ev = touch(head, 'touchmove', 300)
      expect(ev.defaultPrevented).toBe(true)
      touch(head, 'touchend', 300)
      await later(20)
      expect(window.location.hash).toBe('#/ai?c=hercules&chat=c1')   // an old link to Athena opens the Coach
    })

    it('from the grab handle, and from a conversation with nothing to scroll', async () => {
      let host = await open()
      touch(host.querySelector('.grab'), 'touchstart', 400); touch(host.querySelector('.grab'), 'touchmove', 330); touch(host.querySelector('.grab'), 'touchend', 330)
      await later(20)
      expect(window.location.hash).toMatch(/^#\/ai\?c=hercules/)
      window.location.hash = ''
      host = await open()
      const list = host.querySelector('.hc-list')
      touch(list, 'touchstart', 400); touch(list, 'touchmove', 340); touch(list, 'touchmove', 300); touch(list, 'touchend', 300)
      await later(20)
      expect(window.location.hash).toMatch(/^#\/ai\?c=hercules/)
    })

    it('a short slow pull, a pull down, a sideways one, the text box and a scrolling conversation do nothing', async () => {
      const host = await open()
      const head = host.querySelector('.hc-h')
      let now = 1000
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
      touch(head, 'touchstart', 400); touch(head, 'touchmove', 370); now += 2000; touch(head, 'touchend', 370)
      clock.mockRestore()
      touch(head, 'touchstart', 300); touch(head, 'touchmove', 400); touch(head, 'touchmove', 200); touch(head, 'touchend', 200)
      touch(head, 'touchstart', 400, 100); touch(head, 'touchmove', 380, 220); touch(head, 'touchmove', 300, 260); touch(head, 'touchend', 300, 260)
      const box = host.querySelector('textarea')
      touch(box, 'touchstart', 400); touch(box, 'touchmove', 300); touch(box, 'touchend', 300)
      const list = host.querySelector('.hc-list')
      Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 900 })
      Object.defineProperty(list, 'clientHeight', { configurable: true, value: 300 })
      touch(list, 'touchstart', 400); touch(list, 'touchmove', 300); touch(list, 'touchend', 300)
      await later(20)
      expect(window.location.hash).toBe('')
    })
  })
})
