// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  filterPlatformModels,
  platformRequestExample,
  formatPriceBookDate,
} from '../helpers'
import { ModelPrices } from '../model-prices'
import type { PlatformModel, PriceDetails } from '../types'

const mocks = vi.hoisted(() => ({ prices: vi.fn() }))
vi.mock('../api', () => ({ usePlatformPrices: mocks.prices }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const models = ['chat', 'image', 'video', 'audio'].map((type) => ({
  id: `test-${type}`,
  name: `Test ${type}`,
  type,
  tags: [type],
  parameters: [],
  description: '',
  available: true,
  endpoint: type === 'chat' ? '/v1/chat/completions' : '/v1/media/generations',
})) as PlatformModel[]
function data(rate: number | null): PriceDetails {
  return {
    model: models[1],
    currency: 'CREDITS',
    audience: 'account',
    statisticsAvailable: true,
    successRate: rate,
    samples: rate == null ? 0 : 2,
    priceBookId: 'book',
    lockedAt: '2026-09-15T00:00:00Z',
    validUntil: '2030-01-01T00:00:00Z',
    unavailable: [],
    routes: [
      {
        id: 'route1',
        provider: 'Route A',
        sku: 'image-test',
        variantIndex: 0,
        variants: [{ index: 0, label: 'default' }],
        fields: [],
        successRate: rate,
        samples: rate == null ? 0 : 2,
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
      },
    ],
  }
}
describe('complete platform model catalog', () => {
  it('uses the selected route ID and its own parameter defaults in both media requests', () => {
    const selected = {
      ...data(null).routes[0],
      id: '94ab67158fe5abd515c6b792',
      parameters: [
        { name: 'duration', label: 'Duration', type: 'number', default: 4 },
        {
          name: 'resolution',
          label: 'Resolution',
          type: 'select',
          default: '480p',
        },
      ],
    }
    const request = platformRequestExample(models[2], selected)
    expect(request).toMatchObject({
      route_id: selected.id,
      params: { duration: 4, resolution: '480p' },
    })
    expect(request).not.toHaveProperty('provider')
  })
  it('keeps every modality searchable by model ID and applies independent categories', () => {
    expect(filterPlatformModels(models, 'all', '')).toHaveLength(4)
    expect(filterPlatformModels(models, 'audio', '')[0].id).toBe('test-audio')
    expect(filterPlatformModels(models, 'all', 'TEST-VIDEO')[0].id).toBe(
      'test-video'
    )
    expect(filterPlatformModels(models, 'image', 'video')).toHaveLength(0)
  })
  it('keeps media parameters in params without changing published field names', () => {
    const model = {
      ...models[2],
      parameters: [
        { name: 'duration', label: 'Duration', type: 'number', default: 5 },
        { name: 'audio_url', label: 'Audio', type: 'string', required: true },
      ],
    }
    const request = platformRequestExample(model)
    expect(request).toMatchObject({
      model: 'test-video',
      params: { duration: 5, audio_url: '<audio_url>' },
    })
    expect(request).not.toHaveProperty('provider')
  })
  it('lists AI tools only under their own category and never adds a prompt to their example', () => {
    const tool = {
      ...models[1],
      id: 'tool-image-enhance',
      category: 'tool',
      parameters: [
        { name: 'image_url', label: 'Image', type: 'string', required: true },
      ],
    } as PlatformModel
    expect(filterPlatformModels([...models, tool], 'tool', '')).toEqual([tool])
    expect(filterPlatformModels([...models, tool], 'image', '')).toHaveLength(1)
    expect(platformRequestExample(tool)).toEqual({
      model: 'tool-image-enhance',
      params: { image_url: '<image_url>' },
    })
  })
})
describe('account model price details', () => {
  it('shows zero success as zero, actual price and price-book validity', () => {
    mocks.prices.mockReturnValue({
      data: data(0),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })
    render(<ModelPrices model='test-image' />)
    expect(screen.getByText('0%')).toBeTruthy()
    expect(screen.getByText('0.0%')).toBeTruthy()
    // The card's starting price and the open price table.
    expect(screen.getAllByText('0.06')).toHaveLength(2)
    expect(screen.getByText(/Valid until/)).toBeTruthy()
    expect(screen.getByText(/Your account prices/)).toBeTruthy()
    expect(screen.queryByText('100%')).toBeNull()
  })
  it('does not represent missing statistics as healthy', () => {
    mocks.prices.mockReturnValue({
      data: data(null),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })
    render(<ModelPrices model='test-image' />)
    expect(screen.getByText('No recent samples')).toBeTruthy()
    expect(screen.queryByText('100%')).toBeNull()
  })
  it('hides stale prices on failed refresh and lets the user retry', () => {
    const retry = vi.fn()
    mocks.prices.mockReturnValue({
      data: data(100),
      isLoading: false,
      isError: true,
      refetch: retry,
    })
    render(<ModelPrices model='test-image' />)
    expect(screen.queryByText('0.06')).toBeNull()
    expect(screen.getByText('Unable to load model prices')).toBeTruthy()
    fireEvent.click(screen.getByRole('button'))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

it('explains the per-video quote instead of an empty price list for video HD', () => {
  mocks.prices.mockReturnValue({
    data: { ...data(null), routes: [], liveQuote: true },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })
  render(<ModelPrices model='tool-video-enhance' />)
  expect(screen.getByText(/Video HD pricing depends on duration/)).toBeTruthy()
  expect(
    screen.queryByText('No published route prices are available.')
  ).toBeNull()
})

it('formats project Chinese locale IDs without crashing the actual price page', () => {
  expect(formatPriceBookDate('2026-09-15T00:00:00Z', 'zhCN')).toContain('08:00')
  expect(formatPriceBookDate('2026-09-15T00:00:00Z', 'zhTW')).toContain('08:00')
  expect(formatPriceBookDate('bad-date', 'zhCN')).toBe('—')
})

it('shows video HD reference prices and one live route without claiming daily locked prices', () => {
  const detail = data(null)
  detail.liveQuote = true
  detail.statisticsAvailable = false
  detail.routes[0].rows[0].estimate = {
    nativeUnit: 'second',
    amount: 0.08,
    unitPrice: 0.08,
  }
  mocks.prices.mockReturnValue({
    data: detail,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })
  render(<ModelPrices model='tool-video-enhance' />)
  expect(screen.getAllByText('0.08')).toHaveLength(2)
  expect(screen.getByText('1 routes')).toBeTruthy()
  expect(screen.getByText(/Reference prices checked/)).toBeTruthy()
  expect(screen.queryByText(/Daily price book/)).toBeNull()
  expect(screen.queryByText('Estimated total')).toBeNull()
  expect(
    screen.queryByText(/Statistics are temporarily unavailable/)
  ).toBeNull()
  expect(screen.getByText(/1-second video/)).toBeTruthy()
})
