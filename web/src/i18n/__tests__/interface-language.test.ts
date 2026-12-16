// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { afterEach, expect, it } from 'vitest'

import { createInterfaceLanguageDetector } from '../languages'

function mountPortalRuntime() {
  const runtime = document.createElement('script')
  runtime.type = 'application/json'
  runtime.id = 'platform-portal-runtime'
  runtime.textContent = JSON.stringify({
    origin: window.location.origin,
    basePath: '/api',
    transportPath: '/api/open-platform',
  })
  document.body.append(runtime)
}

afterEach(() => {
  document.querySelector('#platform-portal-runtime')?.remove()
  window.localStorage.clear()
})

it('a mounted portal visitor without a saved choice starts in Simplified Chinese even with an English browser', () => {
  mountPortalRuntime()
  expect(navigator.language).toBe('en-US')
  expect(createInterfaceLanguageDetector().detect()).toBe('zhCN')
})

it.each(['en', 'zhTW'])(
  'keeps the saved portal language %s on reload',
  (language) => {
    mountPortalRuntime()
    window.localStorage.setItem('newapi:portal:i18nextLng', language)
    expect(createInterfaceLanguageDetector().detect()).toBe(language)
  }
)

it('a standalone New API keeps browser language detection', () => {
  expect(createInterfaceLanguageDetector().detect()).toBe('en-US')
})

it('loads a saved language on demand and keeps English fallback and Chinese available', async () => {
  mountPortalRuntime()
  window.localStorage.setItem('newapi:portal:i18nextLng', 'fr')
  const { default: i18n } = await import('../config')
  await i18n.changeLanguage('fr')
  expect(i18n.t('Cancel')).toBe('Annuler')
  expect(i18n.hasResourceBundle('ja', 'translation')).toBe(false)
  await i18n.changeLanguage('zhCN')
  expect(i18n.t('Cancel')).toBe('取消')
  await i18n.changeLanguage('en')
  expect(i18n.t('Cancel')).toBe('Cancel')
})
