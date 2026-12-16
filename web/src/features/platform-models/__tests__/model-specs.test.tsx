// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ModelPrices } from '../model-prices'
import {
  choiceLabel,
  collectSpecs,
  priceTable,
  routeParameters,
} from '../specs'
import type {
  ModelParameter,
  ModelType,
  PriceDetails,
  PriceRoute,
  Scalar,
  SpecPrices,
} from '../types'

const mocks = vi.hoisted(() => ({ prices: vi.fn() }))
vi.mock('../api', () => ({ usePlatformPrices: mocks.prices }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const select = (
  name: string,
  values: Scalar[],
  labels: string[] = []
): ModelParameter => ({
  name,
  label: name,
  type: 'select',
  options: values.map((value, index) => ({
    value,
    label: labels[index] ?? String(value),
  })),
})
const upload = (name: string, max: number): ModelParameter => ({
  name,
  label: name,
  type: 'upload',
  max,
})
const rate = (amount: number) => [
  { unit: 'second' as const, label: '', min: amount, max: amount },
]
const prices: SpecPrices = {
  fields: [
    {
      name: 'version',
      label: '版本',
      options: [
        { value: '标准', label: '标准' },
        { value: 'Mini', label: 'Mini' },
      ],
    },
    {
      name: 'resolution',
      label: '分辨率',
      options: [
        { value: '480p', label: '480p' },
        { value: '720p', label: '720p' },
        { value: '4K', label: '4K' },
      ],
    },
  ],
  rows: [
    { values: { version: '标准', resolution: '480p' }, rates: [] },
    { values: { version: '标准', resolution: '720p' }, rates: rate(0.6844) },
    { values: { version: '标准', resolution: '4K' }, rates: [] },
    { values: { version: 'Mini', resolution: '480p' }, rates: rate(0.1642) },
    { values: { version: 'Mini', resolution: '720p' }, rates: rate(0.3498) },
    { values: { version: 'Mini', resolution: '4K' }, rates: [] },
  ],
  complete: true,
}
const parameters = [
  select('resolution', ['480p', '720p', '4K']),
  select('duration', [4, 5, 6, 7, 8]),
  select('ratio', ['adaptive', '16:9']),
  select('version', ['标准', 'Mini']),
  upload('images', 9),
  select('seed_mode', ['a', 'b']),
]
const routeOf = (id: string, extra: Partial<PriceRoute> = {}): PriceRoute => ({
  id,
  provider: id,
  sku: 'Test video',
  variantIndex: 0,
  variants: [{ index: 0, label: 'default' }],
  fields: [],
  rows: [],
  successRate: null,
  samples: 0,
  available: true,
  parameters,
  specPrices: prices,
  ...extra,
})
const detail = (type: ModelType, routes: PriceRoute[]): PriceDetails => ({
  model: {
    id: 'test',
    name: 'Test video',
    type,
    tags: [],
    description: '',
    parameters: [],
    endpoint: '/v1/media/generations',
  } as unknown as PriceDetails['model'],
  currency: 'CREDITS',
  audience: 'account',
  statisticsAvailable: true,
  successRate: null,
  samples: 0,
  priceBookId: 'book',
  lockedAt: '2026-12-16T00:00:00Z',
  validUntil: '2030-01-01T00:00:00Z',
  unavailable: [],
  routes,
})
const show = (data: PriceDetails) => {
  mocks.prices.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })
  render(<ModelPrices model='test' />)
}

describe('published specifications', () => {
  it('joins the names routes give one field and puts the fields customers ask for first', () => {
    const specs = collectSpecs(
      [
        [select('video_resolution', ['720p', '1080p']), upload('images', 4)],
        [select('resolution', ['480p', '720p']), upload('image_urls', 9)],
        [select('seconds', [4, 5, 6, 7]), select('seed_mode', ['a'])],
      ],
      'video'
    )
    expect(specs.primary.map((group) => group.key)).toEqual([
      'resolution',
      'duration',
    ])
    expect(specs.primary[0].options.map((option) => option.label)).toEqual([
      '480P',
      '720P',
      '1080P',
    ])
    expect(specs.primary[1].range).toEqual({ min: 4, max: 7 })
    expect(specs.extra.map((group) => group.key)).toEqual(['seed_mode'])
    expect(specs.uploads).toEqual({ image: 9, video: 0, audio: 0 })
  })
  it('reads 1K / 2K / 4K out of pixel sizes', () => {
    const specs = collectSpecs(
      [[select('size', ['auto', '1024x1024', '2048x2048', '3840x2160'])]],
      'image'
    )
    expect(specs.primary[0].key).toBe('resolution')
    expect(specs.primary[0].options.map((option) => option.label)).toEqual([
      '1K',
      '2K',
      '4K',
    ])
  })
  it('gives automatic one name, bare lengths a unit and raw values a readable name', () => {
    const [ratio] = collectSpecs(
      [
        [select('ratio', ['auto'], ['自适应'])],
        [select('aspect_ratio', ['adaptive', '1:1'])],
      ],
      'video'
    ).primary
    expect(ratio.options.map((option) => option.label)).toEqual([
      'Automatic',
      '1:1',
    ])
    expect(choiceLabel({ value: 5, label: '5' }, 'seconds')).toBe('5s')
    expect(choiceLabel({ value: 5, label: '5秒' }, 'duration')).toBe('5秒')
    expect(choiceLabel({ value: 'happy', label: 'happy' }, 'emotion')).toBe(
      'Happy'
    )
  })
  it('leaves out a tier the route cannot sell, but only when every price is known', () => {
    const tiers = (route: PriceRoute) =>
      routeParameters(route)[0].options?.map((option) => option.value)
    expect(tiers(routeOf('a'))).toEqual(['480p', '720p'])
    expect(
      tiers(routeOf('a', { specPrices: { ...prices, complete: false } }))
    ).toEqual(['480p', '720p', '4K'])
  })
  it('runs resolutions across the top and merges rows priced alike', () => {
    const table = priceTable(prices)
    expect(table.column?.name).toBe('resolution')
    expect(table.rows.map((row) => row.labels)).toEqual([['标准'], ['Mini']])
    const same = priceTable({
      ...prices,
      rows: prices.rows.map((row) => ({ ...row, rates: rate(1) })),
    })
    expect(same.rows).toHaveLength(1)
    expect(same.rows[0].labels).toEqual(['标准', 'Mini'])
  })
})

describe('price detail layout', () => {
  it('shows what the model supports before its prices, then every specification price', () => {
    show(detail('video', [routeOf('VIP-1')]))
    const panel = within(
      screen.getByRole('region', { name: 'Supported specifications' })
    )
    for (const text of ['480P', '720P', '4–8 s', 'Automatic', 'Mini']) {
      expect(panel.getByText(text)).toBeTruthy()
    }
    expect(panel.getByTitle('16:9')).toBeTruthy()
    expect(panel.queryByText('4K')).toBeNull()
    expect(panel.getByText('Images ≤ 9')).toBeTruthy()
    expect(panel.queryByText('seed_mode')).toBeNull()
    fireEvent.click(panel.getByText('1 more parameters'))
    expect(panel.getByText('seed_mode')).toBeTruthy()

    const table = within(screen.getByRole('table'))
    expect(table.getByRole('columnheader', { name: '720P' })).toBeTruthy()
    expect(table.getByText('0.6844')).toBeTruthy()
    expect(table.getAllByText('Not offered')).toHaveLength(3)
  })
  it("names each route's own tiers when there is more than one", () => {
    show(
      detail('video', [
        routeOf('VIP-1'),
        routeOf('VIP-2', {
          parameters: [select('resolution', ['1080p'])],
          specPrices: {
            fields: [],
            rows: [{ values: {}, rates: rate(2) }],
            complete: true,
          },
        }),
      ])
    )
    const second = within(screen.getByRole('region', { name: /^VIP-2/ }))
    expect(second.getByText('1080P')).toBeTruthy()
    expect(second.queryByText('480P')).toBeNull()
  })
  it('keeps the rate table for a server that does not send specification prices', () => {
    const route = routeOf('VIP-1', {
      specPrices: undefined,
      rows: [
        {
          key: 0,
          name: 'Default',
          contextThreshold: null,
          characterUnit: null,
          tokenRates: [],
          longContextRates: [],
          estimate: { nativeUnit: 'call', amount: 0.06, unitPrice: 0.06 },
        },
      ],
    })
    show(detail('image', [route]))
    expect(within(screen.getByRole('table')).getByText('0.06')).toBeTruthy()
  })
})
