// A password field with an eye beside it: one tap shows what was typed, another hides it again.
// Every field where a person types their own account password uses this (sign-in, create
// account, reset, change password, confirm it is you), so a typo can be seen before it is sent.
// Every other prop goes to the <input>, which keeps its autocomplete names for password managers.
import { forwardRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'

const PasswordInput = forwardRef(function PasswordInput({ className = 'input', wrapClassName = '', ...rest }, ref) {
  const [shown, setShown] = useState(false)
  return (
    <span className={'pw-wrap ' + wrapClassName}>
      <input ref={ref} {...rest} className={className + ' pw-input'} type={shown ? 'text' : 'password'}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      {/* preventDefault on mousedown keeps the focus, and the caret, in the field. */}
      <button type="button" className="pw-eye" aria-label={shown ? t('Hide password') : t('Show password')} aria-pressed={shown}
        onMouseDown={e => e.preventDefault()} onClick={() => setShown(s => !s)}>
        <Icon name={shown ? 'eye.off' : 'eye'} />
      </button>
    </span>
  )
})

export default PasswordInput
