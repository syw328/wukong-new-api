// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import {
  ChevronDown,
  Clapperboard,
  Clock3,
  FileAudio2,
  Gauge,
  Images,
  type LucideIcon,
  MonitorPlay,
  RectangleHorizontal,
  Ruler,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'

import {
  collectSpecs,
  routeParameters,
  type SpecGroup,
  type SpecUploads,
} from './specs'
import type { ModelType, PlatformModel, PriceRoute } from './types'

const ICONS: Record<string, LucideIcon> = {
  resolution: MonitorPlay,
  duration: Clock3,
  ratio: RectangleHorizontal,
  version: Sparkles,
  mode: Clapperboard,
  quality: Gauge,
  size: Ruler,
  format: FileAudio2,
}
// Long lists (34 pixel sizes, 17 voices) show enough to recognise and say how many there are.
const CHIP_LIMIT = 12
const SIZE_LIMIT = 6

/** A small outline in the ratio's own shape. */
function RatioShape(props: { ratio: string }) {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(props.ratio)
  if (!match) return null
  const [width, height] = [Number(match[1]), Number(match[2])]
  const scale = 13 / Math.max(width, height)
  return (
    <i
      aria-hidden
      className='spec-ratio'
      style={{
        width: Math.max(3, width * scale),
        height: Math.max(3, height * scale),
      }}
    />
  )
}

function useRangeText() {
  const { t } = useTranslation()
  return (group: SpecGroup): string => {
    if (!group.range) return ''
    const { min, max } = group.range
    return group.key === 'duration'
      ? t('{{min}}–{{max}} s', { min, max })
      : `${min}–${max}`
  }
}

function useUploadTexts() {
  const { t } = useTranslation()
  return (uploads: SpecUploads): string[] =>
    [
      uploads.image > 0 && t('Images ≤ {{count}}', { count: uploads.image }),
      uploads.video > 0 && t('Videos ≤ {{count}}', { count: uploads.video }),
      uploads.audio > 0 && t('Audio ≤ {{count}}', { count: uploads.audio }),
    ].filter((text) => typeof text === 'string')
}

function SpecValues(props: { group: SpecGroup }) {
  const { t } = useTranslation()
  const { group } = props
  const range = useRangeText()(group)
  if (group.kind) {
    return (
      <span className='spec-text'>
        {t(group.kind === 'switch' ? 'On / off' : 'Free text')}
      </span>
    )
  }
  const shown = group.options.slice(
    0,
    group.key === 'size' ? SIZE_LIMIT : CHIP_LIMIT
  )
  return (
    <span className='spec-chips'>
      {range && <span className='spec-chip is-range'>{range}</span>}
      {shown.map((option) => (
        <span key={option.value} className='spec-chip' title={option.value}>
          {group.key === 'ratio' && <RatioShape ratio={option.value} />}
          {t(option.label)}
        </span>
      ))}
      {group.options.length > shown.length && (
        <span className='spec-text'>
          {t('{{count}} options in total', { count: group.options.length })}
        </span>
      )}
    </span>
  )
}

/** Everything the model can produce across its routes, before any price. */
export function SpecPanel(props: {
  model: PlatformModel
  routes: PriceRoute[]
}) {
  const { t } = useTranslation()
  const uploadTexts = useUploadTexts()
  const type = props.model.type
  if (type === 'chat') return null
  const published = props.routes
    .map(routeParameters)
    .filter((list) => list.length)
  const specs = collectSpecs(
    published.length ? published : [props.model.parameters],
    type
  )
  const uploads = uploadTexts(specs.uploads)
  // An audio or tool model may have none of the usual headline fields; lead with what it does publish.
  const lead = specs.primary.length ? specs.primary : specs.extra.slice(0, 4)
  const extra = specs.extra.filter((group) => !lead.includes(group))
  if (!lead.length && !uploads.length) return null
  return (
    <section className='spec-panel' aria-label={t('Supported specifications')}>
      <header>
        <h3>{t('Supported specifications')}</h3>
        {published.length > 1 && (
          <p>
            {t('Combined from all routes; each route lists its own below.')}
          </p>
        )}
      </header>
      <dl className='spec-grid'>
        {lead.map((group) => {
          const Icon = ICONS[group.key] || SlidersHorizontal
          return (
            <div key={group.key}>
              <dt>
                <Icon aria-hidden />
                {t(group.label)}
              </dt>
              <dd>
                <SpecValues group={group} />
              </dd>
            </div>
          )
        })}
        {uploads.length > 0 && (
          <div>
            <dt>
              <Images aria-hidden />
              {t('Reference materials')}
            </dt>
            <dd className='spec-chips'>
              {uploads.map((text) => (
                <span key={text} className='spec-chip'>
                  {text}
                </span>
              ))}
            </dd>
          </div>
        )}
      </dl>
      {extra.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className='spec-more group/more'>
            {t('{{count}} more parameters', { count: extra.length })}
            <ChevronDown
              aria-hidden
              className='size-3.5 transition-transform group-data-panel-open/more:rotate-180'
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <dl className='spec-extra'>
              {extra.map((group) => (
                <div key={group.key}>
                  <dt>{t(group.label)}</dt>
                  <dd>
                    <SpecValues group={group} />
                  </dd>
                </div>
              ))}
            </dl>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

/** One line of what a route takes: its resolutions, length and reference limits. */
export function RouteSpecLine(props: { route: PriceRoute; type: ModelType }) {
  const { t } = useTranslation()
  const rangeText = useRangeText()
  const uploadTexts = useUploadTexts()
  if (props.type === 'chat') return null
  const specs = collectSpecs([routeParameters(props.route)], props.type)
  const find = (key: string) => specs.primary.find((item) => item.key === key)
  const tiers = find('resolution')?.options.filter(
    (option) => !/^(?:auto|adaptive)$/i.test(option.value)
  )
  const length = find('duration')
  const choices = (key: string) =>
    props.type === 'audio' &&
    find(key)
      ?.options.map((option) => t(option.label))
      .join(' / ')
  const facts = [
    choices('format'),
    choices('sample_rate'),
    length &&
      (rangeText(length) ||
        length.options.map((option) => t(option.label)).join(' / ')),
    ...uploadTexts(specs.uploads),
  ].filter(Boolean)
  if (!tiers?.length && !facts.length) return null
  return (
    <div className='route-spec-line'>
      {tiers?.map((option) => (
        <span key={option.value} className='spec-chip'>
          {t(option.label)}
        </span>
      ))}
      {facts.length > 0 && <span>{facts.join(' · ')}</span>}
    </div>
  )
}
