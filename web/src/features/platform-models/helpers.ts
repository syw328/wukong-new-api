// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { toIntlLocale } from '@/i18n/languages'

import type {
  PlatformModel,
  ModelCategory,
  ModelSummary,
  MarketFiltersValue,
  MarketSort,
  PriceRoute,
} from './types'

export function modelCategory(model: PlatformModel): ModelCategory {
  return model.category || model.type
}

export function filterPlatformModels(
  models: PlatformModel[],
  type: ModelCategory | 'all',
  search: string,
  filters: Partial<MarketFiltersValue> = {},
  summaries: Record<string, ModelSummary> = {}
): PlatformModel[] {
  const text = search.trim().toLowerCase()
  return models.filter(
    (model) =>
      (type === 'all' || modelCategory(model) === type) &&
      (!filters.vendor ||
        filters.vendor === 'all' ||
        (model.vendor || 'Other') === filters.vendor) &&
      (!filters.tag ||
        filters.tag === 'all' ||
        model.tags.some(
          (tag) => tag.toLocaleLowerCase() === filters.tag?.toLocaleLowerCase()
        )) &&
      (!filters.billing ||
        filters.billing === 'all' ||
        summaries[model.id]?.billingUnits.includes(
          filters.billing as ModelSummary['billingUnits'][number]
        )) &&
      `${model.name} ${model.id} ${model.vendor || ''} ${model.tags.join(' ')}`
        .toLowerCase()
        .includes(text)
  )
}

export type ModelListEntry =
  | { kind: 'model'; model: PlatformModel }
  | { kind: 'family'; id: string; title: string; models: PlatformModel[] }

/**
 * Folds a model list the way the hall does: a family with two or more listed
 * members becomes one entry where its first member stood; other models stay rows.
 */
export function foldPlatformModelFamilies(
  models: PlatformModel[]
): ModelListEntry[] {
  const members = new Map<string, PlatformModel[]>()
  for (const model of models) {
    if (!model.family) continue
    members.set(model.family.id, [
      ...(members.get(model.family.id) || []),
      model,
    ])
  }
  const placed = new Set<string>()
  const entries: ModelListEntry[] = []
  for (const model of models) {
    const group = model.family && members.get(model.family.id)
    if (!model.family || !group || group.length < 2) {
      entries.push({ kind: 'model', model })
    } else if (!placed.has(model.family.id)) {
      placed.add(model.family.id)
      entries.push({ kind: 'family', ...model.family, models: group })
    }
  }
  return entries
}

export function platformRequestExample(
  model: PlatformModel,
  route?: PriceRoute
): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const field of route?.parameters || model.parameters) {
    const value =
      field.default ?? field.options?.find((option) => option.is_default)?.value
    if (value != null) params[field.name] = value
    else if (field.required && field.options?.length) {
      params[field.name] = field.options[0].value
    } else if (field.required && field.type === 'upload') {
      const url = 'https://example.com/replace-with-your-reference.png'
      params[field.name] =
        Number(field.max) > 1 ||
        ['images', 'videos', 'audios', 'clips', 'reference_urls'].includes(
          field.name
        )
          ? [url]
          : url
    } else if (field.required) {
      params[field.name] = field.type.includes('multi')
        ? ['https://example.com/reference.png']
        : `<${field.name}>`
    }
  }
  // AI tools take their source by URL; only the ones that describe a scene publish a prompt parameter.
  if (model.category === 'tool') return { model: model.id, params }
  return {
    model: model.id,
    ...(route ? { route_id: route.id } : {}),
    prompt: 'A clean, softly lit product scene',
    params,
  }
}

export function formatPriceBookDate(value: string, language: string): string {
  const time = new Date(value)
  if (!Number.isFinite(time.getTime())) return '—'
  return new Intl.DateTimeFormat(toIntlLocale(language) ?? 'en', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(time)
}

export function formatMarketAmount(value: number): string {
  if (value > 0 && value < 0.0001) return '＜0.0001'
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(
    value
  )
}
export function sortMarketModels(
  models: PlatformModel[],
  sort: MarketSort,
  summaries: Record<string, ModelSummary>
): PlatformModel[] {
  if (sort === 'default') return models
  return [...models].sort((a, b) => {
    const left = summaries[a.id],
      right = summaries[b.id]
    if (sort === 'price') {
      const ap = left?.startingPrice,
        bp = right?.startingPrice
      if (!ap || !bp) return Number(!ap) - Number(!bp)
      return ap.unit.localeCompare(bp.unit) || ap.amount - bp.amount
    }
    if (sort === 'success') {
      return (right?.successRate ?? -1) - (left?.successRate ?? -1)
    }
    if (sort === 'routes') {
      return (right?.routeCount ?? -1) - (left?.routeCount ?? -1)
    }
    return a.name.localeCompare(b.name)
  })
}
/** The lowest price a route sells at, whichever specification is being looked at; `from` when others cost more. */
export function routeStartingPrice(route: PriceRoute): {
  unit: string
  amount: number
  input?: number | null
  output?: number | null
  from: boolean
} | null {
  const published = route.variants
    .map((variant) => variant.price)
    .filter((price) => price != null)
    .sort((a, b) => a.unit.localeCompare(b.unit) || a.amount - b.amount)[0]
  if (published) {
    const others = (route.specPrices?.rows || []).flatMap((row) => row.rates)
    return {
      ...published,
      from: others.some(
        (rate) =>
          rate.unit === published.unit &&
          (rate.label === '' ||
            rate.label === (published.input != null ? 'input' : 'output')) &&
          rate.max > published.amount
      ),
    }
  }
  const shown = routePriceOrder(route)
  return Number.isFinite(shown.amount)
    ? {
        ...shown,
        input: route.rows[0]?.tokenRates.find((rate) => rate.label === 'input')
          ?.amount,
        output: route.rows[0]?.tokenRates.find(
          (rate) => rate.label === 'output'
        )?.amount,
        from: false,
      }
    : null
}

function routePriceOrder(route: PriceRoute): {
  unit: string
  amount: number
} {
  const row = route.rows[0]
  if (!row) return { unit: 'unknown', amount: Infinity }
  if (
    row.tokenRates.length &&
    (!row.estimate || row.estimate.nativeUnit === 'tokens')
  ) {
    return {
      unit: 'tokens',
      amount:
        row.tokenRates.find((rate) => rate.label === 'input')?.amount ??
        row.tokenRates[0].amount,
    }
  }
  let amount = row.estimate?.unitPrice ?? Infinity
  if (row.estimate?.nativeUnit === 'call') amount = row.estimate.amount
  if (row.estimate?.nativeUnit === 'characters') {
    amount = row.characterUnit ?? Infinity
  }
  return { unit: row.estimate?.nativeUnit || 'unknown', amount }
}
