// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { useTranslation } from 'react-i18next'

import type { BillingUnit, ModelType } from './types'

export const RATE_LABELS: Record<string, string> = {
  input: 'Input',
  output: 'Output',
  cachedInput: 'Cached input',
  cacheWrite: 'Cache write',
  inputImage: 'Image input',
  referenceVideo: 'Reference video',
}

export function useBillingUnit(type: ModelType) {
  const { t } = useTranslation()
  return (unit: BillingUnit | string): string => {
    if (unit === 'call') return t(type === 'image' ? 'image' : 'request')
    if (unit === 'second') return t('second')
    if (unit === 'characters') return t('1M characters')
    if (unit === 'tokens') return t('1M tokens')
    return t(unit)
  }
}
