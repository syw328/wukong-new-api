// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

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
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <AccountBillingHistory />
    </QueryClientProvider>
  )
}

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
