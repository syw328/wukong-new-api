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
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { AiKeyManagement } from '../ai-key-management'

const path = '/api/token/ai-management-key'
const token = 'sk-ai-test-only'
const active = {
  enabled: true,
  limit: 10.25,
  allocated: 3,
  models: ['model-a'],
  masked_key: 'sk-ai-****only',
  expires_at: '2027-02-01T10:00:00Z',
}
let client: QueryClient

function setup(enabled = false) {
  const user = userEvent.setup()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/models') {
      return { data: { success: true, data: ['model-a', 'model-b'] } }
    }
    expect(url).toBe(path)
    return {
      data: {
        success: true,
        data: enabled
          ? active
          : { enabled: false, allocated: 0, limit: 0, models: [] },
      },
    }
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: token, status: active } },
  })
  vi.spyOn(api, 'delete').mockResolvedValue({
    data: {
      success: true,
      data: { ...active, enabled: false, masked_key: '' },
    },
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

test('requires a valid budget, allowed models and confirmation, then copies a one-time site-specific prompt', async () => {
  const user = setup()
  const input = await screen.findByLabelText('Total allocation limit (credits)')
  const issue = screen.getByRole('button', { name: 'Authorize AI' })
  await user.type(input, '10.25')
  expect(issue).toBeDisabled()
  await user.click(
    await screen.findByRole('combobox', {
      name: 'Please select at least one model',
    })
  )
  await user.click(await screen.findByRole('option', { name: 'model-a' }))
  await user.keyboard('{Escape}')
  expect(issue).toBeEnabled()
  await user.type(input, '3')
  expect(issue).toBeDisabled()
  await user.clear(input)
  await user.type(input, '1000001')
  expect(issue).toBeDisabled()
  await user.clear(input)
  await user.type(input, '10.25')
  await user.click(issue)
  expect(api.post).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: 'Confirm' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(api.post).toHaveBeenCalledWith(path, {
    limit: 10.25,
    models: ['model-a'],
    expires_in_hours: 24,
  })
  await user.click(
    dialog.getByRole('button', { name: 'Copy instructions for AI' })
  )
  const prompt = await navigator.clipboard.readText()
  expect(dialog.getByText(/sk-ai-test-only/).textContent).toBe(prompt)
  expect(prompt).toContain('auto_setup')
  expect(prompt).toContain('create one yourself')
  expect(prompt).toContain('ordinary key, base URL and model')
  expect(prompt).toContain('verify without paid calls')
  expect(prompt).toContain(`GET ${window.location.origin}/v1/keys/ai-guide`)
  expect(prompt).toContain(`Authorization: Bearer ${token}`)
  expect(prompt).not.toContain('sk-mgmt-')
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByText(/sk-ai-test-only/)).not.toBeInTheDocument()
  )
  expect(screen.getByText(active.masked_key)).toBeVisible()
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data)
    )
  ).not.toContain(token)
  expect(
    JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state.data)
    )
  ).not.toContain(token)
})

test('a rejected reset does not reveal a key or change the grant; revocation remains available and preserves allocations', async () => {
  const user = setup(true)
  vi.mocked(api.post).mockResolvedValueOnce({
    data: { success: false, message: 'denied' },
  })
  const input = await screen.findByLabelText('Total allocation limit (credits)')
  const reset = screen.getByRole('button', { name: 'Reset AI access' })
  await user.clear(input)
  await user.type(input, '2')
  expect(reset).toBeDisabled()
  await user.clear(input)
  await user.type(input, '8')
  await user.selectOptions(screen.getByLabelText('Validity'), '168')
  await user.click(reset)
  await user.click(await screen.findByRole('button', { name: 'Confirm' }))
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(path, {
      limit: 8,
      models: ['model-a'],
      expires_in_hours: 168,
    })
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText(active.masked_key)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Revoke AI access' }))
  expect(api.delete).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: 'Confirm' }))
  await screen.findByRole('button', { name: 'Authorize AI' })
  expect(api.delete).toHaveBeenCalledWith(path)
  expect(screen.getByText('3')).toBeVisible()
  expect(screen.queryByText(active.masked_key)).toBeNull()
})
