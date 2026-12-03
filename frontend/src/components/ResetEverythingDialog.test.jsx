// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResetEverythingDialog from './ResetEverythingDialog.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// The locked confirmation in front of "Reset everything" (lib/reset-confirm.js): it lists what
// goes, and the delete button does nothing until the confirmation word is typed.
let host, root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const inventory = { workouts: 446, routines: 4, bodyweight: 0, customEx: 18, total: 468 }
function render(props = {}) {
  const close = vi.fn(), onConfirm = vi.fn(), onExport = vi.fn()
  act(() => root.render(<ResetEverythingDialog inventory={inventory} signedIn close={close} onConfirm={onConfirm} onExport={onExport} {...props} />))
  return { close, onConfirm, onExport }
}
const deleteButton = () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Delete everything')
const field = () => host.querySelector('#reset-confirm-word')
// React tracks an input's value itself, so a test has to set it the way the browser does.
const type = text => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field(), text)
  field().dispatchEvent(new Event('input', { bubbles: true }))
})

describe('ResetEverythingDialog', () => {
  it('lists every kind that has entries with its count, and leaves out the empty ones', () => {
    render()
    const rows = [...host.querySelectorAll('.reset-confirm-list .item')].map(r => r.textContent)
    expect(rows).toEqual(['Workouts446', 'Routines4', 'Custom exercises18'])
  })

  it('says a server copy is kept when signed in, and that none is when not', () => {
    render()
    expect(host.textContent).toContain('The server keeps one copy from before the reset')
    render({ signedIn: false })
    expect(host.textContent).toContain('No copy is kept anywhere')
  })

  it('keeps the delete button disabled, and a tap on it inert, until the word is typed', () => {
    const { close, onConfirm } = render()
    expect(deleteButton().disabled).toBe(true)
    act(() => { deleteButton().click() })
    type('DELET')
    expect(deleteButton().disabled).toBe(true)
    act(() => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(onConfirm).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('confirms once the word is typed, in any case', () => {
    const { close, onConfirm } = render()
    type('delete')
    expect(deleteButton().disabled).toBe(false)
    act(() => { deleteButton().click() })
    expect(close).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('Enter in the field confirms too, once the word is right', () => {
    const { onConfirm } = render()
    type('DELETE')
    act(() => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('offers a backup without closing, and Cancel closes without deleting', () => {
    const { close, onConfirm, onExport } = render()
    act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Export a backup first').click() })
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Cancel').click() })
    expect(close).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
