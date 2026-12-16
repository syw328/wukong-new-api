// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { AiKeyManagement } from '../ai-key-management'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: (props: { to: string; className?: string; children: ReactNode }) => (
    <a href={props.to} className={props.className}>
      {props.children}
    </a>
  ),
}))

const path = '/api/token/ai-management-key'
const token = 'sk-ai-test-only'
const on = {
  enabled: true,
  masked_key: 'sk-ai-****only',
  created_at: '2027-02-01T10:00:00Z',
  last_used_at: null,
}
const off = { enabled: false, created_at: null, last_used_at: null }
let client: QueryClient

function setup(enabled = false) {
  const user = userEvent.setup()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    expect(url).toBe(path)
    return { data: { success: true, data: enabled ? on : off } }
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: token, status: on } },
  })
  vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: off },
  })
  render(
    <QueryClientProvider client={client}>
      <AiKeyManagement />
    </QueryClientProvider>
  )
  return user
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

test('one click issues the AI copy and puts a site-specific prompt on the clipboard', async () => {
  const user = setup()
  expect(
    await screen.findByText('Switch all my keys to price first', {
      exact: false,
    })
  ).toBeVisible()
  await user.click(
    await screen.findByRole('button', { name: 'Copy for my AI' })
  )
  await screen.findByText('Copied. Paste it to your AI.')
  expect(api.post).toHaveBeenCalledWith(path)
  const prompt = await navigator.clipboard.readText()
  expect(prompt).toContain(
    `curl -s ${window.location.origin}/v1/keys/ai-guide -H "Authorization: Bearer ${token}"`
  )
  expect(prompt).toContain('choose channels')
  expect(prompt).not.toContain('sk-mgmt-')
  expect(screen.getByText(on.masked_key)).toBeVisible()
  // The full key stays out of every cache.
  const cached = JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data),
    client
      .getMutationCache()
      .getAll()
      .map((m) => m.state.data),
  ])
  expect(cached).not.toContain(token)
})

test('turning it off asks first and keeps the page ready to copy again', async () => {
  const user = setup(true)
  expect(await screen.findByText(on.masked_key)).toBeVisible()
  expect(screen.getByText('Not used yet')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Turn off' }))
  expect(api.delete).not.toHaveBeenCalled()
  const dialog = within(await screen.findByRole('alertdialog'))
  await user.click(dialog.getByRole('button', { name: 'Turn off' }))
  await waitFor(() => expect(api.delete).toHaveBeenCalledWith(path))
  await waitFor(() =>
    expect(screen.queryByText(on.masked_key)).not.toBeInTheDocument()
  )
  expect(screen.getByRole('button', { name: 'Copy for my AI' })).toBeEnabled()
})
