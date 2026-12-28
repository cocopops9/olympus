import React from 'react'
import { t } from '../lib/i18n.js'
import { logByDistance, logBySpeed } from '../lib/cardio-distance.js'

/**
 * The title over the speed or distance of a cardio exercise, which is also the switch between
 * the two (lib/cardio-distance.js), the way the weight title switches kg and lb. It asks nothing:
 * the value on screen is worked out from the other one and the duration, and a second tap undoes it.
 */
export default function CardioMeasure({ byDistance, label, onChange, className = '' }) {
  const action = t('Switch to {0}', byDistance ? t('Speed') : t('Distance'))
  return <button type="button" className={className + ' unit-hd'} aria-label={action} title={action}
    onClick={() => onChange(byDistance ? logBySpeed : logByDistance)}>{label}</button>
}
