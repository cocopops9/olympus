import React from 'react'
import { Segmented } from './ui.jsx'
import { t } from '../lib/i18n.js'
import { logByDistance, logBySpeed } from '../lib/cardio-distance.js'

/** Which measurement the sets of a cardio exercise are logged by (lib/cardio-distance.js). */
export default function CardioMeasure({ byDistance, onChange }) {
  return <Segmented className="cardio-measure" value={byDistance ? 'distance' : 'speed'}
    onChange={value => onChange(value === 'distance' ? logByDistance : logBySpeed)}
    options={[{ value: 'speed', label: t('Speed') }, { value: 'distance', label: t('Distance') }]} />
}
