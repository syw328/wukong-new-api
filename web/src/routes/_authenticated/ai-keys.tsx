// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { createFileRoute } from '@tanstack/react-router'

import { AiKeyManagement } from '@/features/keys/components/ai-key-management'

export const Route = createFileRoute('/_authenticated/ai-keys')({
  component: AiKeyManagement,
})
