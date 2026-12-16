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
/**
 * LobeHub Icon Loader
 * Dynamically load and render icons from @lobehub/icons
 *
 * Supports:
 * - Basic: "OpenAI", "OpenAI.Color"
 * - Chained properties: "OpenAI.Avatar.type={'platform'}"
 * - Size parameter: getLobeIcon("OpenAI", 20)
 */

import Claude from '@lobehub/icons/es/Claude/components/Color'
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Color'
import Doubao from '@lobehub/icons/es/Doubao/components/Color'
import Flux from '@lobehub/icons/es/Flux/components/Mono'
import Gemini from '@lobehub/icons/es/Gemini/components/Color'
import Hunyuan from '@lobehub/icons/es/Hunyuan/components/Color'
import Jimeng from '@lobehub/icons/es/Jimeng/components/Color'
import Kling from '@lobehub/icons/es/Kling/components/Color'
import Midjourney from '@lobehub/icons/es/Midjourney/components/Mono'
import Minimax from '@lobehub/icons/es/Minimax/components/Color'
import Mistral from '@lobehub/icons/es/Mistral/components/Color'
import Moonshot from '@lobehub/icons/es/Moonshot/components/Mono'
import Ollama from '@lobehub/icons/es/Ollama/components/Mono'
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono'
import Qwen from '@lobehub/icons/es/Qwen/components/Color'
import Suno from '@lobehub/icons/es/Suno/components/Mono'
import { toc } from '@lobehub/icons/es/toc'
import Vidu from '@lobehub/icons/es/Vidu/components/Mono'
import XAI from '@lobehub/icons/es/XAI/components/Mono'
import Zhipu from '@lobehub/icons/es/Zhipu/components/Color'
import { Suspense } from 'react'

import { IconLumen } from '@/assets/custom/icon-lumen'
import { IconSub2api } from '@/assets/custom/icon-sub2api'
import { IconWan } from '@/assets/custom/icon-wan'

import { RegistryIcon } from './lobe-registry-icon'

const CUSTOM_ICONS: Record<string, React.ComponentType<{ size?: number }>> = {
  Sub2API: IconSub2api,
  Wan: IconWan,
  Lumen: IconLumen,
}

// Keep the common marketplace logos synchronous without shipping the whole
// icon picker (including avatars and wordmarks) on every portal visit.
const MARKET_ICONS: typeof CUSTOM_ICONS = {
  'Claude.Color': Claude,
  'DeepSeek.Color': DeepSeek,
  'Doubao.Color': Doubao,
  'Gemini.Color': Gemini,
  Flux,
  Ollama,
  'Hunyuan.Color': Hunyuan,
  'Jimeng.Color': Jimeng,
  'Mistral.Color': Mistral,
  'Kling.Color': Kling,
  Midjourney,
  'Minimax.Color': Minimax,
  Moonshot,
  OpenAI,
  'OpenAI.Color': OpenAI,
  'Qwen.Color': Qwen,
  Suno,
  Vidu,
  XAI,
  'Zhipu.Color': Zhipu,
}

/**
 * Get LobeHub icon component by name
 * @param iconName - Icon name/description (e.g., "OpenAI", "OpenAI.Color", "Claude.Avatar")
 * @param size - Icon size (default: 20)
 * @returns Icon component or fallback
 *
 * @example
 * getLobeIcon("OpenAI", 24)
 * getLobeIcon("OpenAI.Color", 20)
 * getLobeIcon("Claude.Avatar.type={'platform'}", 32)
 */
export function getLobeIcon(
  iconName: string | undefined | null,
  size: number = 20
): React.ReactNode {
  const trimmedName = typeof iconName === 'string' ? iconName.trim() : ''
  if (!trimmedName) {
    return (
      <div
        className='bg-muted text-muted-foreground flex items-center justify-center rounded-full text-xs font-medium'
        style={{ width: size, height: size }}
      >
        ?
      </div>
    )
  }

  const Icon =
    CUSTOM_ICONS[trimmedName.split('.')[0]] ?? MARKET_ICONS[trimmedName]
  if (Icon) return <Icon size={size} />
  return (
    <Suspense
      fallback={<span aria-hidden style={{ width: size, height: size }} />}
    >
      <RegistryIcon name={trimmedName} size={size} />
    </Suspense>
  )
}

// The selector uses the same installed icon registry as the renderer.
export function getLobeIconNames(): string[] {
  const names = toc.flatMap((icon) =>
    icon.param.hasColor ? [icon.id, `${icon.id}.Color`] : [icon.id]
  )
  return [...new Set([...names, ...Object.keys(CUSTOM_ICONS)])].sort()
}
