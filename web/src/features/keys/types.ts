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
import { z } from 'zod'

// ============================================================================
// API Key Schema & Types
// ============================================================================

export const routingStrategySchema = z.enum([
  'balanced',
  'cheapest',
  'fastest',
  'most_reliable',
])
export type RoutingStrategy = z.infer<typeof routingStrategySchema>
export const keyRoutingPolicySchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  mode: z.enum(['automatic', 'custom']).optional(),
  default_strategy: routingStrategySchema,
  allowed_strategies: z.array(routingStrategySchema).min(1).max(4),
  allow_fixed_routes: z.boolean(),
  model_rules: z
    .array(
      z.object({
        model: z.string(),
        route_ids: z.array(z.string()).min(1).max(32).optional(),
        route_order: z.enum(['strategy', 'manual']).optional(),
        default_strategy: routingStrategySchema,
        allowed_strategies: z.array(routingStrategySchema).min(1).max(4),
      })
    )
    .max(500),
})
export type KeyRoutingPolicy = z.infer<typeof keyRoutingPolicySchema>

export const apiKeySchema = z.object({
  id: z.number(),
  name: z.string(),
  key: z.string(),
  status: z.number(), // 1: enabled, 2: disabled, 3: expired, 4: exhausted
  remain_quota: z.number(),
  used_quota: z.number(),
  unlimited_quota: z.boolean(),
  expired_time: z.number(), // -1 for never expires
  created_time: z.number(),
  accessed_time: z.number(),
  group: z.string().nullish().default(''),
  auto_groups: z.array(z.string()).nullish().default(null),
  cross_group_retry: z
    .preprocess((v) => {
      if (v === 1) return true
      if (v === 0) return false
      return v
    }, z.boolean())
    .optional()
    .default(false),
  routing_policy: keyRoutingPolicySchema.nullish(),
  model_limits_enabled: z.boolean(),
  model_limits: z.string().nullish().default(''),
  allow_ips: z.string().nullish().default(''),
  allow_api_edit: z.boolean().optional(),
})

export type ApiKey = z.infer<typeof apiKeySchema>

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface GetApiKeysParams {
  p?: number
  size?: number
}

export interface GetApiKeysResponse {
  success: boolean
  message?: string
  data?: {
    items: ApiKey[]
    total: number
    page: number
    page_size: number
  }
}

export interface SearchApiKeysParams {
  keyword?: string
  token?: string
  p?: number
  size?: number
}

export interface ApiKeyFormData {
  name: string
  remain_quota: number
  expired_time: number
  unlimited_quota: boolean
  routing_policy?: KeyRoutingPolicy | null
  model_limits_enabled: boolean
  model_limits: string
  allow_ips: string
  group: string
  auto_groups: string[]
  cross_group_retry: boolean
  allow_api_edit: boolean
}

export interface TokenAutoGroupsConfig {
  groups: string[]
  max_count: number
}

// ============================================================================
// Dialog Types
// ============================================================================

export type ApiKeysDialogType =
  | 'create'
  | 'update'
  | 'delete'
  | 'batch-delete'
  | 'cc-switch'
  | 'management-key'

/** The account's single sk-mgmt- key for /v1/keys; the full value is never returned again. */
export interface ManagementKeyStatus {
  enabled: boolean
  masked_key?: string
  created_at: string | null
  last_used_at: string | null
}

export interface AiManagementGrant {
  limit: number
  models: string[]
  expires_in_hours: number
}

export interface AiManagementStatus extends ManagementKeyStatus {
  expires_at: string | null
  limit: number
  allocated: number
  models: string[]
}
