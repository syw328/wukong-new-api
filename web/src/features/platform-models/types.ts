// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
export type ModelType = 'chat' | 'image' | 'video' | 'audio'
// AI tools (image processing, video HD) keep their media type but list as their own category.
export type ModelCategory = ModelType | 'tool'
export type Scalar = string | number | boolean | null
export type ModelParameter = {
  name: string
  label: string
  type: string
  description?: string
  required?: boolean
  min?: number
  max?: number
  step?: number
  default?: Scalar
  options?: Array<{ value: Scalar; label: string; is_default?: boolean }>
}
export type PlatformModel = {
  id: string
  name: string
  type: ModelType
  description: string
  available: boolean
  tags: string[]
  parameters: ModelParameter[]
  endpoint: string
  quote_endpoint?: string
  vendor?: string
  category?: 'tool'
  // The hall's fold: one brand (GPT, Claude …) or one model sold through several routes (Seedance 2.5).
  family?: { id: string; title: string }
  picker_order?: number
  client_apps?: string[]
  protocol?: string
  icon?: string
}
export type PriceField = ModelParameter & { value: Scalar }
export type PriceRow = {
  key: number
  name: string
  characterUnit: number | null
  contextThreshold: number | null
  tokenRates: Array<{ label: string; amount: number }>
  longContextRates: Array<{ label: string; amount: number }>
  estimate: { nativeUnit: string; amount: number; unitPrice: number } | null
}
// One price a specification sells at; a route served by several upstream channels gives a range.
export type SpecRate = {
  unit: BillingUnit
  label: string
  min: number
  max: number
}
export type SpecPrices = {
  // Only the fields that change the price.
  fields: Array<{
    name: string
    label: string
    options: Array<{ value: Scalar; label: string }>
  }>
  // A row without rates is a combination the route does not sell today.
  rows: Array<{ values: Record<string, Scalar>; rates: SpecRate[] }>
  complete: boolean
}
export type PriceRoute = {
  available?: boolean
  reason?: string
  speed?: {
    p50Ms: number
    metric: string
    samples: number
    window: string
  } | null
  id: string
  provider: string
  sku: string
  parameters?: ModelParameter[]
  variantIndex: number
  variants: Array<{
    index: number
    label: string
    values?: Record<string, Scalar>
    price?: StartingPrice | null
  }>
  specPrices?: SpecPrices
  fields: PriceField[]
  rows: PriceRow[]
  successRate: number | null
  samples: number
}
export type PriceDetails = {
  model: PlatformModel
  routes: PriceRoute[]
  statisticsAvailable: boolean
  successRate: number | null
  samples: number
  priceBookId: string
  lockedAt: string
  validUntil: string
  audience: 'account' | 'site'
  currency: string
  unavailable: Array<{ id: string; provider: string; sku: string }>
  liveQuote?: boolean
}
export type PriceSelections = Record<
  string,
  { variantIndex: number; values: Record<string, Scalar> }
>
export const TYPE_LABELS: Record<ModelCategory | 'all', string> = {
  all: 'All models',
  chat: 'Language models',
  image: 'Image models',
  video: 'Video models',
  audio: 'Audio models',
  tool: 'AI tools',
}

export type BillingUnit = 'call' | 'tokens' | 'second' | 'characters'
export type StartingPrice = {
  amount: number
  unit: BillingUnit
  input?: number | null
  output?: number | null
  routeId: string
  variantIndex: number
  values: Record<string, Scalar>
}
export type ModelSummary = {
  startingPrice: StartingPrice | null
  billingUnits: BillingUnit[]
  minimumComplete: boolean
  routeCount: number
  availableRouteCount?: number
  pricedRouteCount: number
  unavailableRouteCount: number
  successRate: number | null
  samples: number
  statisticsAvailable: boolean
  liveQuote?: boolean
}
export type MarketSummaries = {
  summaries: Record<string, ModelSummary>
  pricesAvailable: boolean
  audience: 'account' | 'site'
  currency: string
  priceBookId: string
  lockedAt: string
  validUntil: string
}
export type MarketFiltersValue = {
  category: ModelCategory | 'all'
  vendor: string
  tag: string
  billing: string
}
export type MarketSort = 'default' | 'name' | 'price' | 'success' | 'routes'
