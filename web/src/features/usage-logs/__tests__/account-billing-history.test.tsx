// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import i18next, { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'

import zhTW from '@/i18n/locales/zh-TW.json'
import zhCN from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { AccountBillingHistory } from '../components/account-billing-history'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: () => 745 }))

const record = {
  id: 'call',
  createdAt: '2026-12-07T09:13:00Z',
  model: 'Claude Opus',
  cost: 7.202421,
  status: 'success',
  billingStatus: 'settled',
}
function show(i18n = i18next) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AccountBillingHistory />
      </I18nextProvider>
    </QueryClientProvider>
  )
}

it.each([
  { language: 'zhCN', locale: 'zh-CN', resource: zhCN },
  { language: 'zhTW', locale: 'zh-TW', resource: zhTW },
])(
  'renders bill amounts and dates in $language',
  async ({ language, locale, resource }) => {
    const i18n = createInstance()
    await i18n.init({ lng: language, resources: { [language]: resource } })
    vi.mocked(api.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { records: [record], totalCost: 1027.967326, nextBefore: null },
      },
    })
    show(i18n)
    expect(
      await screen.findByText(`1,027.967326 ${i18n.t('credits')}`)
    ).toBeVisible()
    expect(screen.getByText(`7.202421 ${i18n.t('credits')}`)).toBeVisible()
    const date = new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'medium',
    })
    expect(
      screen.getByText(date.format(new Date(record.createdAt)), {
        normalizer: (text) => text,
      })
    ).toBeVisible()
  }
)

it('shows the account bill, distinguishes released failures from pending costs, and pages back to older charges', async () => {
  const current = {
    data: {
      success: true,
      data: {
        totalCost: 27.967326,
        nextBefore: 'call',
        records: [
          record,
          {
            ...record,
            id: 'failed',
            status: 'failed',
            cost: 0,
            billingStatus: 'released',
          },
          { ...record, id: 'pending', cost: null, billingStatus: 'reserved' },
        ],
      },
    },
  }
  vi.mocked(api.get)
    .mockResolvedValue(current)
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          totalCost: 27.967326,
          nextBefore: null,
          records: [{ ...record, id: 'earlier', model: 'Earlier call' }],
        },
      },
    })
  show()
  expect(await screen.findByText('7.202421 credits')).toBeVisible()
  expect(screen.getByText('27.967326 credits')).toBeVisible()
  expect(screen.getByText('0 credits')).toBeVisible()
  expect(screen.getByText('Failed')).toBeVisible()
  expect(screen.getAllByText('Pending')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText('Earlier call')).toBeVisible()
  expect(api.get).toHaveBeenLastCalledWith(
    '/api/platform-account-usage',
    expect.objectContaining({ params: { days: '7', before: 'call' } })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
  expect(await screen.findByText('0 credits')).toBeVisible()
})

it('shows a failed query and lets the user retry before displaying an empty bill', async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce({
      data: { success: false, message: 'Bill unavailable' },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { totalCost: 0, nextBefore: null, records: [] },
      },
    })
  show()
  expect(await screen.findByText('Bill unavailable')).toBeVisible()
  expect(screen.queryByText('No records')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No records')).toBeVisible()
})
