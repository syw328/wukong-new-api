// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import type { KeyRoutingPolicy, RoutingStrategy } from '../types'

export const routingStrategies: RoutingStrategy[] = [
  'balanced',
  'cheapest',
  'fastest',
  'most_reliable',
]
export const routingDescriptions: Record<RoutingStrategy | 'custom', string> = {
  balanced: 'Balance success rate, price and speed across available routes.',
  cheapest: 'Prefer the lowest account price for the requested specification.',
  fastest: 'Prefer faster recent responses and generation times.',
  most_reliable: 'Prefer reliable routes with enough recent samples.',
  custom: 'Only use the selected models and routes in the order you set.',
}
export function newRoutingPolicy(): KeyRoutingPolicy {
  return {
    version: 2,
    mode: 'automatic',
    default_strategy: 'most_reliable',
    allowed_strategies: ['most_reliable'],
    allow_fixed_routes: false,
    model_rules: [],
  }
}
export function changeRoutingStrategy(
  policy: KeyRoutingPolicy,
  strategy: RoutingStrategy
): KeyRoutingPolicy {
  return {
    ...policy,
    version: 2,
    mode: policy.mode || 'automatic',
    default_strategy: strategy,
    allowed_strategies: [strategy],
  }
}
export function selectModelRoutes(
  policy: KeyRoutingPolicy,
  model: string,
  ids: string[]
): KeyRoutingPolicy {
  const existing = policy.model_rules.find((rule) => rule.model === model)
  const rule = {
    model,
    default_strategy: policy.default_strategy,
    allowed_strategies: [...policy.allowed_strategies],
    ...existing,
    route_ids: ids,
    route_order: existing?.route_order || ('strategy' as const),
  }
  return {
    ...policy,
    version: 2,
    mode: 'custom',
    model_rules: [
      ...policy.model_rules.filter((item) => item.model !== model),
      ...(ids.length ? [rule] : []),
    ],
  }
}
export function routingDraftValid(
  policy: KeyRoutingPolicy,
  models: string[]
): boolean {
  if (!models.length || models.length !== policy.model_rules.length) {
    return false
  }
  const selected = new Set(models)
  return policy.model_rules.every(
    (rule) => !!rule.route_ids?.length && selected.delete(rule.model)
  )
}
