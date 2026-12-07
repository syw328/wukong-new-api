// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { fireEvent, render, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { expect, it, vi } from 'vitest'

import { UsageLogs } from '../index'

const mode = vi.hoisted(() => ({ platform: true, role: 1 }))
vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useParams: () => ({ section: 'common' }) }),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: { platform_key_routing: mode.platform } }),
}))
vi.mock('@/hooks/use-sidebar-config', () => ({
  useSidebarConfig: (groups: unknown) => groups,
}))
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({ auth: { user: { role: mode.role } } }),
}))
vi.mock('@/components/layout', () => {
  const slot = ({ children }: PropsWithChildren) => children
  return {
    SectionPageLayout: Object.assign(slot, {
      Title: slot,
      Actions: slot,
      Content: slot,
    }),
  }
})
vi.mock('../components/account-billing-history', () => ({
  AccountBillingHistory: () => <p>Customer receipts</p>,
}))
vi.mock('../components/usage-logs-table', () => ({
  UsageLogsTable: () => <p>Gateway requests</p>,
}))
vi.mock('../components/dialogs/user-info-dialog', () => ({
  UserInfoDialog: () => null,
}))
vi.mock(
  '@/features/system-settings/general/channel-affinity/cache-stats-dialog',
  () => ({ CacheStatsDialog: () => null })
)

it('opens a platform member’s bill first and keeps the gateway request log available', () => {
  render(<UsageLogs />)
  expect(screen.getByText('Customer receipts')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Common Logs' }))
  expect(screen.getByText('Gateway requests')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Billing History' }))
  expect(screen.getByText('Customer receipts')).toBeVisible()
})

it.each([
  { platform: false, role: 1 },
  { platform: true, role: 100 },
])(
  'keeps gateway logs for standalone or administrator views',
  ({ platform, role }) => {
    Object.assign(mode, { platform, role })
    try {
      render(<UsageLogs />)
      expect(screen.queryByRole('tab', { name: 'Billing History' })).toBeNull()
      expect(screen.getByText('Gateway requests')).toBeVisible()
    } finally {
      Object.assign(mode, { platform: true, role: 1 })
    }
  }
)
