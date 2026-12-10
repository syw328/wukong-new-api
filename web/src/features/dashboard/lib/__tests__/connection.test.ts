// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { describe, expect, test } from 'vitest'

import { buildClaudeCodeCommand, pickClaudeCodeModels } from '../connection'

describe('Claude Code snippet', () => {
  test('fills every Claude Code tier from models that support Claude Code', () => {
    const models = pickClaudeCodeModels(
      [
        { id: 'claude-haiku-x', client_apps: ['claude'] },
        { id: 'claude-opus-chat', client_apps: [] },
        { id: 'claude-sonnet-x', client_apps: ['claude', 'codex'] },
      ],
      'claude-sonnet-x'
    )
    // A tier without a Claude Code model falls back to the primary model,
    // never to an official name this site may not sell.
    expect(models).toEqual({
      model: 'claude-sonnet-x',
      opus: 'claude-sonnet-x',
      sonnet: 'claude-sonnet-x',
      haiku: 'claude-haiku-x',
    })
    const command = buildClaudeCodeCommand({
      baseUrl: 'https://site.test',
      apiKey: 'sk-test',
      models,
    })
    expect(command.split('\n')).toEqual([
      'export ANTHROPIC_BASE_URL="https://site.test"',
      'export ANTHROPIC_AUTH_TOKEN="sk-test"',
      'export ANTHROPIC_MODEL="claude-sonnet-x"',
      'export ANTHROPIC_DEFAULT_OPUS_MODEL="claude-sonnet-x"',
      'export ANTHROPIC_DEFAULT_SONNET_MODEL="claude-sonnet-x"',
      'export ANTHROPIC_DEFAULT_HAIKU_MODEL="claude-haiku-x"',
      'claude',
    ])
  })
})
