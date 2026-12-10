// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
// Connection snippets shown on the overview. Display copies use a masked key;
// only an explicit copy fetches the real key and rebuilds the same snippet.

export function formatDisplayKey(key?: string): string {
  if (!key) return 'sk-...'
  if (key.length <= 14) return key
  return `${key.slice(0, 7)}...${key.slice(-4)}`
}

export function buildCurlCommand(args: {
  endpoint: string
  apiKey: string
  model: string
}): string {
  return [
    `curl ${args.endpoint} \\`,
    '  -H "Content-Type: application/json" \\',
    `  -H "Authorization: Bearer ${args.apiKey}" \\`,
    `  -d '{"model":"${args.model}","messages":[{"role":"user","content":"Say hello in one sentence."}]}'`,
  ].join('\n')
}

export type ClaudeCodeModels = {
  model: string
  opus: string
  sonnet: string
  haiku: string
}

/**
 * Fill every model slot Claude Code reads, the same three tiers the CC Switch
 * import sets. An empty tier would make Claude Code request its built-in
 * official model name, which this site may not sell.
 */
export function pickClaudeCodeModels(
  models: Array<{ id: string; client_apps?: string[] }>,
  primary: string
): ClaudeCodeModels {
  const ids = models
    .filter((model) => model.client_apps?.includes('claude'))
    .map((model) => model.id)
  const tier = (name: string) =>
    ids.find((id) => id.toLowerCase().includes(name)) ?? primary
  return {
    model: primary,
    opus: tier('opus'),
    sonnet: tier('sonnet'),
    haiku: tier('haiku'),
  }
}

export function buildClaudeCodeCommand(args: {
  baseUrl: string
  apiKey: string
  models: ClaudeCodeModels
}): string {
  return [
    `export ANTHROPIC_BASE_URL="${args.baseUrl}"`,
    `export ANTHROPIC_AUTH_TOKEN="${args.apiKey}"`,
    `export ANTHROPIC_MODEL="${args.models.model}"`,
    `export ANTHROPIC_DEFAULT_OPUS_MODEL="${args.models.opus}"`,
    `export ANTHROPIC_DEFAULT_SONNET_MODEL="${args.models.sonnet}"`,
    `export ANTHROPIC_DEFAULT_HAIKU_MODEL="${args.models.haiku}"`,
    'claude',
  ].join('\n')
}
