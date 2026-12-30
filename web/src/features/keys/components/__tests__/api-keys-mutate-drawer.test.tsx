/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'

const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { QueryClient, QueryClientProvider } =
  await import('@tanstack/react-query')
const { api } = await import('@/lib/api')
const { ApiKeysProvider } = await import('../api-keys-provider')
const { ApiKeysMutateDrawer } = await import('../api-keys-mutate-drawer')
const { ApiKeysDialogs } = await import('../api-keys-dialogs')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

type ApiMethod = (url: string, data?: unknown) => Promise<{ data: unknown }>
type MockableApi = {
  get: ApiMethod
  post: ApiMethod
}
type RenderedDrawer = {
  queryClient: InstanceType<typeof QueryClient>
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get
const originalPost = apiClient.post
let renderedDrawer: RenderedDrawer | null = null

function installApiFixtures(createdPayloads: Array<Record<string, unknown>>) {
  apiClient.get = async (url) => {
    switch (url) {
      case '/api/platform-catalog':
        return {
          data: {
            success: true,
            data: {
              models: [
                {
                  id: 'gpt-image-2',
                  name: 'Canvas Image',
                  type: 'image',
                  vendor: 'OpenAI',
                  tags: ['4K'],
                  parameters: [],
                  description: '',
                  available: true,
                },
                {
                  id: 'seedance-2.0-fast',
                  name: 'Seedance Fast',
                  type: 'video',
                  vendor: 'ByteDance',
                  tags: [],
                  parameters: [],
                  description: '',
                  available: true,
                },
              ],
            },
          },
        }
      case '/api/token/routing-options?model=gpt-image-2':
        return {
          data: {
            success: true,
            data: {
              model: { name: 'Canvas Image' },
              routes: ['A', 'B'].map((name, index) => ({
                id: (index ? 'b' : 'a').repeat(24),
                provider: `Route ${name}`,
                sku: 'image',
                available: true,
                reason: '',
                speed: null,
                startingPrice: { amount: 0.01, unit: 'call' },
                successRate: null,
                samples: 0,
                variantIndex: 0,
                variants: [],
                rows: [],
                fields: [],
              })),
            },
          },
        }
      case '/api/status':
        return {
          data: {
            data: { default_use_auto_group: true, platform_key_routing: true },
          },
        }
      case '/api/user/models':
        return {
          data: { success: true, data: ['gpt-image-2', 'seedance-2.0-fast'] },
        }
      case '/api/user/self/groups':
        return {
          data: {
            success: true,
            data: {
              auto: { desc: 'Automatic routing', ratio: 'auto' },
              default: { desc: 'Standard access', ratio: 1 },
              vip: { desc: 'Priority access', ratio: 2 },
            },
          },
        }
      case '/api/token/auto-groups':
        return {
          data: {
            success: true,
            data: { groups: ['vip', 'default'], max_count: 3 },
          },
        }
      default:
        throw new Error(`Unexpected GET ${url}`)
    }
  }
  apiClient.post = async (url, data) => {
    expect(url).toBe('/api/token/')
    expect(data && typeof data === 'object').toBeTruthy()
    createdPayloads.push(data as Record<string, unknown>)
    return { data: { success: true, data: {} } }
  }
}

async function renderCreateDrawer(
  routePreset?: Parameters<typeof ApiKeysMutateDrawer>[0]['routePreset']
): Promise<void> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const freshAt = Date.now() + 60_000
  queryClient.setQueryData(
    ['status'],
    { default_use_auto_group: true, platform_key_routing: true },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-models'],
    { success: true, data: ['gpt-image-2', 'seedance-2.0-fast'] },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-groups'],
    {
      success: true,
      data: {
        auto: { desc: 'Automatic routing', ratio: 'auto' },
        default: { desc: 'Standard access', ratio: 1 },
        vip: { desc: 'Priority access', ratio: 2 },
      },
    },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['token-auto-groups'],
    {
      success: true,
      data: { groups: ['vip', 'default'], max_count: 3 },
    },
    { updatedAt: freshAt }
  )
  renderedDrawer = { queryClient }

  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <ApiKeysMutateDrawer
            open
            onOpenChange={() => undefined}
            routePreset={routePreset}
          />
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  await waitFor(
    () => {
      const saveButton = findButton('Create API Key', false)
      expect(saveButton).toBeEnabled()
    },
    { timeout: 1500 }
  )
}

function findButton(text: string, required: true): HTMLButtonElement
function findButton(text: string, required: false): HTMLButtonElement | null
function findButton(text: string, required = true): HTMLButtonElement | null {
  const button = screen
    .queryAllByRole<HTMLButtonElement>('button')
    .find((candidate) => candidate.textContent?.includes(text))
  if (required && !button) {
    throw new Error(`Expected button containing "${text}"`)
  }
  return button ?? null
}

function getControlByLabel(labelText: 'Name' | 'Quantity'): HTMLInputElement
function getControlByLabel(labelText: 'Group'): HTMLButtonElement
function getControlByLabel(labelText: 'Auto group order'): HTMLElement
function getControlByLabel(labelText: string): HTMLElement {
  const label = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText
  )
  if (!label) {
    throw new Error(`Expected label "${labelText}"`)
  }

  const control =
    label.control ??
    label
      .closest('[data-slot="form-item"]')
      ?.querySelector<HTMLElement>(
        '[data-slot="form-control"], input, textarea, button[role="combobox"], [role="group"]'
      )
  if (!control) {
    throw new Error(`Expected control for label "${labelText}"`)
  }
  return control
}

function changeInput(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } })
}

function selectComboboxOption(
  trigger: HTMLButtonElement,
  optionDescription: string
): void {
  fireEvent.click(trigger)
  const option = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
  ].find((candidate) => candidate.textContent?.includes(optionDescription))
  if (!option) {
    throw new Error(`Expected option containing "${optionDescription}"`)
  }
  fireEvent.click(option)
}

afterEach(() => {
  apiClient.get = originalGet
  apiClient.post = originalPost
  localStorage.clear()
  if (renderedDrawer) {
    renderedDrawer.queryClient.clear()
    renderedDrawer = null
  }
})

describe('API keys mutate drawer Auto group integration', () => {
  test('inherits the root Auto order and sends an empty override for every batch-created key', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const groupTrigger = getControlByLabel('Group')
    expect(groupTrigger.textContent?.includes('auto')).toBe(true)
    expect(
      document.body.textContent?.includes(
        'Using the complete global Auto order (2 groups)'
      )
    ).toBe(true)
    expect(
      [
        ...document.querySelectorAll('[data-slot="global-auto-order-name"]'),
      ].map((item) => item.textContent)
    ).toEqual(['vip', 'default'])
    expect(findButton('Restore global Auto', true).disabled).toBe(true)

    changeInput(getControlByLabel('Name'), 'batch')
    changeInput(getControlByLabel('Quantity'), '2')
    fireEvent.click(findButton('Create API Key', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(2))

    expect(createdPayloads.length).toBe(2)
    expect(createdPayloads[0]?.name).toBe('batch')
    for (const payload of createdPayloads) {
      expect(payload.group).toBe('auto')
      expect(payload.auto_groups).toEqual([])
      expect(payload.cross_group_retry).toBe(true)
    }
  })

  test('preserves an unsaved custom order and mode after Auto to ordinary to Auto changes', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const autoOrderControl = getControlByLabel('Auto group order')
    const addGroupTrigger = autoOrderControl.querySelector<HTMLButtonElement>(
      'button[role="combobox"]'
    )
    if (!addGroupTrigger) {
      throw new Error('Expected Auto group order combobox')
    }
    selectComboboxOption(addGroupTrigger, 'Priority access')

    expect(
      document.querySelector('button[aria-label="Remove vip"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    expect(document.querySelector('button[aria-label="Remove vip"]')).toBe(null)
    selectComboboxOption(groupTrigger, 'Automatic routing')

    expect(
      document.querySelector('button[aria-label="Remove vip"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    changeInput(getControlByLabel('Name'), 'custom')
    fireEvent.click(findButton('Create API Key', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.auto_groups).toEqual(['vip'])
  })
})

test('API config edits stay off for a new key until the owner turns them on', async () => {
  const payloads: Array<Record<string, unknown>> = []
  installApiFixtures(payloads)
  await renderCreateDrawer()
  changeInput(getControlByLabel('Name'), 'locked-key')
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(payloads).toHaveLength(1))
  expect(payloads[0]?.allow_api_edit).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: /Advanced Settings/ }))
  const toggle = await screen.findByRole('switch', {
    name: 'Allow config changes via API',
  })
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  fireEvent.click(toggle)
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(payloads).toHaveLength(2))
  expect(payloads[1]?.allow_api_edit).toBe(true)
})

test('custom routing cancellation does not change the key draft', async () => {
  const payloads: Array<Record<string, unknown>> = []
  installApiFixtures(payloads)
  await renderCreateDrawer()
  fireEvent.click(screen.getByRole('button', { name: /Custom routes/ }))
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Allow model Canvas Image' })
  )
  fireEvent.click(findButton('Cancel', true))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Custom model routing' })
    ).toBeNull()
  )
  expect(
    screen.getByRole('button', { name: /Success rate priority/ })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(payloads).toHaveLength(0)
})

test('a chosen Key strategy applies to all models without caller strategy overrides', async () => {
  const payloads: Array<Record<string, unknown>> = []
  installApiFixtures(payloads)
  await renderCreateDrawer()
  fireEvent.click(screen.getByRole('button', { name: /Balanced priority/ }))
  expect(screen.queryByText('Configure models and routes')).toBeNull()
  const pin = screen.getByRole('switch', {
    name: 'Let requests choose a route',
  })
  expect(pin).toHaveAttribute('aria-checked', 'true')
  changeInput(getControlByLabel('Name'), 'balanced-key')
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(payloads).toHaveLength(1))
  expect(payloads[0]?.routing_policy).toMatchObject({
    mode: 'automatic',
    default_strategy: 'balanced',
    allowed_strategies: ['balanced'],
    allow_fixed_routes: true,
    model_rules: [],
  })
  fireEvent.click(pin)
  // Changing the strategy afterwards keeps the owner's choice about pinned routes.
  fireEvent.click(screen.getByRole('button', { name: /Price priority/ }))
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(payloads).toHaveLength(2))
  expect(payloads[1]?.routing_policy).toMatchObject({
    default_strategy: 'cheapest',
    allow_fixed_routes: false,
  })
})

test('custom route selection requires routes and saves exact manual order only with the key', async () => {
  const createdPayloads: Array<Record<string, unknown>> = []
  installApiFixtures(createdPayloads)
  await renderCreateDrawer()
  fireEvent.click(screen.getByRole('button', { name: /Custom routes/ }))
  const user = userEvent.setup()
  await user.type(
    screen.getByRole('textbox', { name: 'Search models' }),
    'Canvas'
  )
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Allow model Canvas Image' })
  )
  expect(findButton('Next: routing order', true)).toBeDisabled()
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Select route Route A image' })
  )
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Select route Route B image' })
  )
  fireEvent.click(findButton('Next: routing order', true))
  fireEvent.click(
    screen.getByRole('switch', { name: 'Use manual route order' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Move route down 1' }))
  fireEvent.click(findButton('Apply configuration', true))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Custom model routing' })
    ).toBeNull()
  )
  expect(createdPayloads).toHaveLength(0)
  changeInput(getControlByLabel('Name'), 'routed-media')
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(createdPayloads).toHaveLength(1))
  expect(createdPayloads[0]).toMatchObject({
    model_limits_enabled: true,
    model_limits: 'gpt-image-2',
    routing_policy: {
      version: 2,
      mode: 'custom',
      allow_fixed_routes: true,
      model_rules: [
        {
          model: 'gpt-image-2',
          default_strategy: 'most_reliable',
          allowed_strategies: ['most_reliable'],
          route_order: 'manual',
          route_ids: ['b'.repeat(24), 'a'.repeat(24)],
        },
      ],
    },
  })
})

test('reopening custom routes keeps the selection and switching to automatic clears it', async () => {
  const payloads: Array<Record<string, unknown>> = []
  installApiFixtures(payloads)
  await renderCreateDrawer({ model: 'gpt-image-2', routeId: 'a'.repeat(24) })
  expect(screen.queryByText('Configure models and routes')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Custom routes/ }))
  expect(screen.queryByText('Allow selected models only')).toBeNull()
  expect(
    await screen.findByRole('checkbox', { name: 'Allow model Canvas Image' })
  ).toBeChecked()
  expect(
    await screen.findByRole('checkbox', { name: 'Select route Route A image' })
  ).toBeChecked()
  fireEvent.click(findButton('Cancel', true))
  fireEvent.click(
    await screen.findByRole('button', { name: /Balanced priority/ })
  )
  changeInput(getControlByLabel('Name'), 'automatic')
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(payloads).toHaveLength(1))
  expect(payloads[0]).toMatchObject({
    model_limits_enabled: false,
    model_limits: '',
    routing_policy: { mode: 'automatic', model_rules: [] },
  })
})

test('a price page route link opens the create drawer once and hands the preset over', async () => {
  installApiFixtures([])
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClient.setQueryData(
    ['status'],
    { default_use_auto_group: false, platform_key_routing: true },
    { updatedAt: Date.now() + 60_000 }
  )
  renderedDrawer = { queryClient }
  let opened = 0
  const onOpened = () => {
    opened += 1
  }
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <ApiKeysDialogs
            routePreset={{ model: 'gpt-image-2', routeId: 'a'.repeat(24) }}
            onRoutePresetOpened={onOpened}
          />
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(
    await screen.findByRole('heading', { name: 'Create API Key' })
  ).toBeVisible()
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Custom routes/ })
    ).toHaveAttribute('aria-pressed', 'true')
  )
  expect(opened).toBe(1)
})

test('a route preset from the price page restricts the key to that model', async () => {
  const createdPayloads: Array<Record<string, unknown>> = []
  installApiFixtures(createdPayloads)
  await renderCreateDrawer({ model: 'gpt-image-2', routeId: 'b'.repeat(24) })
  expect(screen.getByRole('button', { name: /Custom routes/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByText('gpt-image-2')).toBeVisible()
  changeInput(getControlByLabel('Name'), 'route-b-key')
  fireEvent.click(findButton('Create API Key', true))
  await waitFor(() => expect(createdPayloads).toHaveLength(1))
  expect(createdPayloads[0]).toMatchObject({
    name: 'route-b-key',
    model_limits_enabled: true,
    model_limits: 'gpt-image-2',
    routing_policy: {
      version: 2,
      mode: 'custom',
      model_rules: [
        {
          model: 'gpt-image-2',
          route_order: 'strategy',
          route_ids: ['b'.repeat(24)],
        },
      ],
    },
  })
})
