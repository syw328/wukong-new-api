// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import type {
  ModelParameter,
  ModelType,
  PriceRoute,
  Scalar,
  SpecPrices,
  SpecRate,
} from './types'

/** Field names (routes spell them differently) → the one label this page uses. */
const FIELD_LABELS: Record<string, string> = {
  resolution: 'Resolution',
  video_resolution: 'Resolution',
  image_resolution: 'Resolution',
  resolution_tier: 'Resolution',
  imageSize: 'Resolution',
  image_size: 'Resolution',
  size: 'Image size',
  aspect_ratio: 'Aspect ratio',
  aspectRatio: 'Aspect ratio',
  ratio: 'Aspect ratio',
  duration: 'Clip length',
  seconds: 'Clip length',
  version: 'Version',
  h3_version: 'Version',
  mv: 'Version',
  mode: 'Generation mode',
  quality: 'Quality',
  audio: 'Audio',
  generate_audio: 'Audio',
  web_search: 'Web search',
  background: 'Image background',
  output_format: 'Output format',
  format: 'Output format',
  sample_rate: 'Sample rate',
  bitrate: 'Bitrate',
  bit_rate: 'Bitrate',
  emotion: 'Emotion',
  emotion_scale: 'Emotion intensity',
  speed: 'Speech speed',
  speech_rate: 'Speech speed',
  volume: 'Volume',
  loudness_rate: 'Volume',
  pitch: 'Pitch',
  pitch_rate: 'Pitch',
  voice_id: 'Voice',
  speaker: 'Voice',
  vocal_gender: 'Vocal gender',
  text_characters: 'Text characters',
}

/** Choices the upstream publishes by raw value only; anything else keeps its published name. */
const OPTION_LABELS: Record<string, string> = {
  auto: 'Automatic',
  adaptive: 'Automatic',
  happy: 'Happy',
  sad: 'Sad',
  angry: 'Angry',
  fearful: 'Fearful',
  surprised: 'Surprised',
  calm: 'Calm',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Highest',
  standard: 'Standard',
  opaque: 'Opaque',
  transparent: 'Transparent',
  none: 'None',
  hd: 'HD',
  turbo: 'Turbo',
}

type SpecOption = { value: string; label: string }
export type SpecGroup = {
  key: string
  /** An English source key for known fields, else the published label. */
  label: string
  options: SpecOption[]
  /** A continuous run of whole numbers, shown as "4–15 s" rather than twelve chips. */
  range?: { min: number; max: number }
  /** On / off fields and free text have no choices to list. */
  kind?: 'switch' | 'text'
}
export type SpecUploads = { image: number; video: number; audio: number }
export type Specs = {
  primary: SpecGroup[]
  extra: SpecGroup[]
  uploads: SpecUploads
}

const RATIO = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/
const PIXELS = /^(\d{3,5})\s*[x×*]\s*(\d{3,5})$/i
const TIER = /^\d+(?:\.\d+)?[kp]$/i
const AUTO = /^(?:auto|adaptive)$/i
// The media API creates one result per request, so a count is not a choice.
const HIDDEN = /^(?:_.*|prompt|notify_url|n|count|source_task_id)$/
const UPLOAD_KIND: Array<[keyof SpecUploads, RegExp]> = [
  ['audio', /audio|sound/i],
  ['video', /video|clips/i],
  ['image', /image|img|frame|mask|reference_urls/i],
]
const PRIMARY: Record<ModelType, string[]> = {
  video: ['resolution', 'duration', 'ratio', 'version', 'mode'],
  image: ['resolution', 'ratio', 'quality', 'version', 'size'],
  audio: [
    'version',
    'quality',
    'format',
    'sample_rate',
    'bitrate',
    'emotion',
    'speed',
  ],
  chat: [],
}
const KEYS: Record<string, string> = {
  video_resolution: 'resolution',
  image_resolution: 'resolution',
  resolution_tier: 'resolution',
  imageSize: 'resolution',
  image_size: 'resolution',
  aspect_ratio: 'ratio',
  aspectRatio: 'ratio',
  seconds: 'duration',
  h3_version: 'version',
  mv: 'version',
  output_format: 'format',
  bit_rate: 'bitrate',
  speech_rate: 'speed',
  loudness_rate: 'volume',
  pitch_rate: 'pitch',
  generate_audio: 'audio',
  speaker: 'voice_id',
}

/** The one key a field is known by, however a route spells it. */
function keyOfName(name: string): string {
  return KEYS[name] || name
}

export function specLabel(name: string, published = ''): string {
  return FIELD_LABELS[name] || published || name
}

/** "480p" → "480P", "1024x1536" → "1024×1536", "happy" → "Happy"; published names stay as they are. */
function optionLabel(label: string): string {
  const text = label.trim()
  const known = OPTION_LABELS[text.toLowerCase()]
  if (known) return known
  if (TIER.test(text)) return text.toUpperCase()
  const pixels = PIXELS.exec(text)
  return pixels ? `${pixels[1]}×${pixels[2]}` : text
}

/** What a published choice is called here: "auto" has one name, and a bare length gets its unit. */
export function choiceLabel(
  option: { value: Scalar; label: string },
  name = ''
): string {
  const value = String(option.value ?? '')
  const text = optionLabel(
    AUTO.test(value) || /^(?:option)?$/i.test(option.label)
      ? value
      : option.label
  )
  return keyOfName(name) === 'duration' && /^\d+(?:\.\d+)?$/.test(text)
    ? `${text}s`
    : text
}

/** The resolution tier a pixel size belongs to, as the routes that name both publish it. */
function pixelTier(size: string, type: ModelType): string {
  const pixels = PIXELS.exec(size)
  if (!pixels) return ''
  const [width, height] = [Number(pixels[1]), Number(pixels[2])]
  if (type === 'video') return `${Math.min(width, height)}P`
  const area = width * height
  if (area < 2_200_000) return '1K'
  return area < 7_000_000 ? '2K' : '4K'
}

function tierOrder(label: string): number {
  const match = /^(\d+(?:\.\d+)?)([kp])$/i.exec(label)
  if (!match) return label === 'Automatic' ? -1 : Infinity
  return Number(match[1]) * (match[2].toLowerCase() === 'k' ? 1080 / 2 : 1)
}

type Draft = {
  label: string
  options: Map<string, SpecOption>
  min?: number
  max?: number
  kind?: SpecGroup['kind']
}

function addOptions(draft: Draft, options: SpecOption[]): void {
  for (const option of options) {
    // "auto" and "adaptive" are one choice under two spellings.
    const key = AUTO.test(option.value) ? 'auto' : option.value.toLowerCase()
    if (!draft.options.has(key)) draft.options.set(key, option)
  }
}

/** A "size" field holds pixels, a tier or a ratio depending on the route. */
function keyOf(field: ModelParameter): string {
  if (field.name !== 'size') return keyOfName(field.name)
  const values = (field.options || []).map((option) => String(option.value))
  if (values.some((value) => RATIO.test(value))) return 'ratio'
  return values.some((value) => TIER.test(value)) ? 'resolution' : 'size'
}

function finish(key: string, draft: Draft): SpecGroup {
  let options = [...draft.options.values()]
  if (key === 'resolution') {
    options = [...options].sort(
      (a, b) => tierOrder(a.label) - tierOrder(b.label)
    )
  }
  const numbers = options
    .map((option) => Number(option.value))
    .filter((value) => Number.isFinite(value))
  const group: SpecGroup = { key, label: draft.label, options }
  if (key === 'duration' && numbers.length) {
    const [min, max] = [Math.min(...numbers), Math.max(...numbers)]
    if (numbers.length > 3 && max - min === numbers.length - 1) {
      group.range = { min, max }
      group.options = options.filter((option) => AUTO.test(option.value))
    } else {
      group.options = [...options].sort(
        (a, b) => Number(a.value) - Number(b.value)
      )
    }
  } else if (!options.length && draft.min != null && draft.max != null) {
    group.range = { min: draft.min, max: draft.max }
  }
  if (!options.length && !group.range) group.kind = draft.kind || 'text'
  return group
}

/** Every specification a set of published parameter lists offers, the ones customers ask for first. */
export function collectSpecs(
  lists: ModelParameter[][],
  type: ModelType
): Specs {
  const drafts = new Map<string, Draft>()
  const uploads: SpecUploads = { image: 0, video: 0, audio: 0 }
  const draftOf = (key: string, label: string): Draft => {
    const known = drafts.get(key)
    if (known) return known
    const draft: Draft = { label, options: new Map() }
    drafts.set(key, draft)
    return draft
  }
  for (const field of lists.flat()) {
    if (HIDDEN.test(field.name)) continue
    const upload =
      field.type === 'upload' ||
      (field.name.endsWith('_url') && !field.options?.length)
    if (upload) {
      const kind = UPLOAD_KIND.find(([, names]) => names.test(field.name))?.[0]
      if (kind) uploads[kind] = Math.max(uploads[kind], field.max || 1)
      continue
    }
    const key = keyOf(field)
    const options = (field.options || [])
      .filter((option) => option.value != null && option.value !== '')
      .map((option) => ({
        value: String(option.value),
        label: choiceLabel(option, field.name),
      }))
    const switches =
      ['boolean', 'switch'].includes(field.type) ||
      (options.length > 0 &&
        options.every((option) => /^(?:true|false)$/.test(option.value)))
    const draft = draftOf(
      key,
      key === 'ratio' ? 'Aspect ratio' : specLabel(key, field.label)
    )
    if (switches) {
      draft.kind = 'switch'
      continue
    }
    addOptions(draft, options)
    if (key === 'size') {
      const tiers = [
        ...new Set(
          options.map((option) => pixelTier(option.value, type)).filter(Boolean)
        ),
      ]
      if (tiers.length) {
        addOptions(
          draftOf('resolution', 'Resolution'),
          tiers.map((tier) => ({ value: tier, label: tier }))
        )
      }
    }
    // A field without a published bound is free text, not "0 to anything".
    if (field.min != null && field.max != null && field.max < 1_000_000) {
      draft.min = Math.min(draft.min ?? field.min, field.min)
      draft.max = Math.max(draft.max ?? field.max, field.max)
    }
  }
  const groups = new Map(
    [...drafts].map(([key, draft]) => [key, finish(key, draft)])
  )
  const primary = PRIMARY[type]
    .map((key) => groups.get(key))
    // Pixel sizes repeat the tiers and ratios, and free text offers nothing to compare.
    .filter(
      (group) =>
        group != null &&
        group.kind !== 'text' &&
        !(group.key === 'size' && groups.has('ratio'))
    ) as SpecGroup[]
  return {
    primary,
    extra: [...groups.values()].filter((group) => !primary.includes(group)),
    uploads,
  }
}

/** Choices no price covers (a tier under maintenance, 4K on a lite version) cannot be ordered. */
function unpricedChoices(prices: SpecPrices | undefined): Set<string> {
  const unpriced = new Set<string>()
  if (!prices?.complete || !prices.rows.some((row) => row.rates.length)) {
    return unpriced
  }
  for (const field of prices.fields) {
    for (const option of field.options) {
      const rows = prices.rows.filter(
        (row) => row.values[field.name] === option.value
      )
      if (rows.length && rows.every((row) => !row.rates.length)) {
        unpriced.add(
          `${keyOfName(field.name)}=${String(option.value).toLowerCase()}`
        )
      }
    }
  }
  return unpriced
}

/** What a route really takes; one that publishes no parameters still names the fields it prices by. */
export function routeParameters(route: PriceRoute): ModelParameter[] {
  const unpriced = unpricedChoices(route.specPrices)
  if (route.parameters?.length) {
    if (!unpriced.size) return route.parameters
    return route.parameters.map((field) => ({
      ...field,
      options: field.options?.filter(
        (option) =>
          !unpriced.has(
            `${keyOfName(field.name)}=${String(option.value).toLowerCase()}`
          )
      ),
    }))
  }
  const priced = (route.specPrices?.fields || []).map((field) => ({
    ...field,
    type: 'select',
  }))
  const names = new Set(priced.map((field) => field.name))
  return [
    ...priced,
    ...route.fields.filter(
      (field) =>
        !names.has(field.name) &&
        field.options?.length &&
        field.name !== 'text_characters'
    ),
  ]
}

export type PriceTable = {
  /** The field across the top; null when one price covers the row. */
  column: SpecPrices['fields'][number] | null
  rowFields: SpecPrices['fields']
  rows: Array<{
    key: string
    labels: string[]
    cells: SpecRate[][]
  }>
}

const optionOf = (field: SpecPrices['fields'][number], value: Scalar): string =>
  choiceLabel(
    {
      value,
      label:
        field.options.find((option) => option.value === value)?.label || '',
    },
    field.name
  )

/** Resolutions run across the top, everything else down the side; rows priced alike are one row. */
export function priceTable(prices: SpecPrices): PriceTable {
  const column =
    prices.fields.length > 1
      ? (prices.fields.find(
          (field) => keyOfName(field.name) === 'resolution'
        ) ??
        [...prices.fields].sort(
          (a, b) => a.options.length - b.options.length
        )[0])
      : null
  const rowFields = prices.fields.filter((field) => field !== column)
  const grouped = new Map<string, { labels: string[]; cells: SpecRate[][] }>()
  for (const row of prices.rows) {
    const label = rowFields
      .map((field) => optionOf(field, row.values[field.name]))
      .join(' · ')
    const entry = grouped.get(label) || {
      labels: [label],
      cells: (column?.options || [null]).map(() => []),
    }
    const index = column
      ? column.options.findIndex(
          (option) => option.value === row.values[column.name]
        )
      : 0
    if (index >= 0) entry.cells[index] = row.rates
    grouped.set(label, entry)
  }
  const merged = new Map<string, { labels: string[]; cells: SpecRate[][] }>()
  for (const entry of grouped.values()) {
    const price = JSON.stringify(entry.cells)
    const known = merged.get(price)
    if (known) known.labels.push(...entry.labels)
    else merged.set(price, entry)
  }
  return {
    column,
    rowFields,
    rows: [...merged.values()].map((entry) => ({
      key: entry.labels.join('|'),
      ...entry,
    })),
  }
}
