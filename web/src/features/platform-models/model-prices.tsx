// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { Link } from '@tanstack/react-router'
import { Calculator, ChevronDown, KeyRound, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table'
import { useStatus } from '@/hooks/use-status'

import { usePlatformPrices } from './api'
import { RATE_LABELS, useBillingUnit } from './billing-units'
import {
  formatMarketAmount,
  formatPriceBookDate,
  routeStartingPrice,
} from './helpers'
import { RouteSpecLine, SpecPanel } from './spec-panel'
import { SpecPriceTable } from './spec-prices'
import { choiceLabel, specLabel } from './specs'
import type {
  ModelType,
  PriceField,
  PriceRoute,
  PriceSelections,
  Scalar,
} from './types'

function amount(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) || value < 0
    ? '—'
    : String(value)
}
function PriceControl(props: {
  field: PriceField
  id: string
  onChange: (value: Scalar) => void
}) {
  const { t } = useTranslation()
  const label = t(specLabel(props.field.name, props.field.label))
  // A bare number needs its unit; named choices ("5 s") already carry one.
  const seconds = /^(?:duration|seconds)$/.test(props.field.name)
  const options = props.field.options || []
  if (options.length || ['boolean', 'switch'].includes(props.field.type)) {
    const entries = options.length
      ? options
      : [
          { value: false, label: t('Off') },
          { value: true, label: t('On') },
        ]
    return (
      <div className='space-y-1.5'>
        <Label className='text-muted-foreground text-xs' htmlFor={props.id}>
          {label}
        </Label>
        <Select
          value={String(props.field.value ?? '')}
          onValueChange={(raw) => {
            const option = entries.find((entry) => String(entry.value) === raw)
            if (option) props.onChange(option.value)
          }}
        >
          <SelectTrigger id={props.id} className='w-full'>
            <SelectValue>
              {t(
                choiceLabel(
                  entries.find(
                    (entry) => entry.value === props.field.value
                  ) ?? { value: props.field.value, label: '' },
                  props.field.name
                )
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {entries.map((entry) => (
              <SelectItem key={String(entry.value)} value={String(entry.value)}>
                {t(choiceLabel(entry, props.field.name))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }
  return (
    <div className='space-y-1.5'>
      <Label className='text-muted-foreground text-xs' htmlFor={props.id}>
        {seconds ? t('{{label}} (seconds)', { label }) : label}
      </Label>
      <Input
        key={String(props.field.value)}
        id={props.id}
        type='number'
        defaultValue={Number(props.field.value ?? props.field.min ?? 1)}
        min={props.field.min}
        max={props.field.max}
        step={props.field.step || 1}
        onBlur={(event) => {
          const value = Number(event.currentTarget.value)
          if (
            event.currentTarget.value &&
            Number.isFinite(value) &&
            value >= (props.field.min ?? 0) &&
            value <= (props.field.max ?? Infinity) &&
            value !== props.field.value
          ) {
            props.onChange(value)
          }
        }}
      />
    </div>
  )
}
// Opens the console's new-key drawer with a custom route rule for exactly
// this model and route. Hidden where the platform does not enforce key routing.
function RouteKeyLink(props: { model: string; routeId: string }) {
  const { t } = useTranslation()
  const { status } = useStatus()
  if (status?.platform_key_routing !== true) return null
  return (
    <Button
      size='sm'
      variant='outline'
      nativeButton={false}
      render={
        <Link
          role='link'
          to='/keys'
          search={{ route_model: props.model, route_id: props.routeId }}
        />
      }
    >
      <KeyRound className='size-3.5' aria-hidden />
      {t('Create a key with this route')}
    </Button>
  )
}

// One line per published rate: language models by token rate, AI tools by their named tier.
function RateTable(props: {
  route: PriceRoute
  type: ModelType
  referenceOnly?: boolean
}) {
  const { t } = useTranslation()
  const unit = useBillingUnit(props.type)
  const route = props.route
  return (
    <div className='spec-price-matrix'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Specification')}</TableHead>
            <TableHead>
              {t(props.referenceOnly ? 'Reference price' : 'Sale price')}
            </TableHead>
            <TableHead>{t('Billing unit')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {route.rows.flatMap((row) => {
            const tokenRows =
              row.tokenRates.length &&
              (props.type === 'chat' || row.estimate?.nativeUnit === 'tokens')
            if (tokenRows) {
              return [
                ...row.tokenRates.map((rate) => (
                  <TableRow key={`${row.key}:${rate.label}`}>
                    <TableCell className='max-w-64 text-xs whitespace-normal'>
                      {t(row.name)} · {t(RATE_LABELS[rate.label] || rate.label)}
                      {row.contextThreshold
                        ? ` (≤ ${row.contextThreshold.toLocaleString()})`
                        : ''}
                    </TableCell>
                    <TableCell className='text-right font-semibold tabular-nums'>
                      {amount(rate.amount)}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {t('credits')} / {t('1M tokens')}
                    </TableCell>
                  </TableRow>
                )),
                ...row.longContextRates.map((rate) => (
                  <TableRow key={`${row.key}:long:${rate.label}`}>
                    <TableCell className='text-xs whitespace-normal'>
                      {t(row.name)} · {t(RATE_LABELS[rate.label] || rate.label)}{' '}
                      (&gt; {row.contextThreshold?.toLocaleString()})
                    </TableCell>
                    <TableCell className='text-right font-semibold tabular-nums'>
                      {amount(rate.amount)}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {t('credits')} / {t('1M tokens')}
                    </TableCell>
                  </TableRow>
                )),
              ]
            }
            let price = row.estimate?.unitPrice
            if (row.estimate?.nativeUnit === 'call') {
              price = row.estimate.amount
            }
            if (row.estimate?.nativeUnit === 'characters') {
              price = row.characterUnit ?? undefined
            }
            return [
              <TableRow key={row.key}>
                <TableCell className='text-xs whitespace-normal'>
                  {t(row.name)}
                </TableCell>
                <TableCell className='text-right text-base font-semibold tabular-nums'>
                  {amount(price)}
                </TableCell>
                <TableCell className='text-muted-foreground text-xs'>
                  {row.estimate
                    ? `${t('credits')} / ${unit(row.estimate.nativeUnit)}`
                    : '—'}
                </TableCell>
              </TableRow>,
              !props.referenceOnly &&
              row.estimate &&
              row.estimate.nativeUnit !== 'call' ? (
                <TableRow key={`${row.key}:estimate`} className='bg-muted/30'>
                  <TableCell className='text-xs'>
                    {t('Estimated total')}
                  </TableCell>
                  <TableCell className='text-right font-semibold'>
                    {amount(row.estimate.amount)}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {t('credits')}
                  </TableCell>
                </TableRow>
              ) : null,
            ]
          })}
          {!route.rows.length && (
            <TableRow>
              <TableCell colSpan={3}>
                {t(
                  props.referenceOnly
                    ? 'Quoted per video before each task'
                    : 'Price temporarily unavailable'
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  )
}

type FixedField = {
  name: string
  label: string
  options: Array<{ value: Scalar; label: string }>
}
/** The fields that tell a route's published samples apart, offered as ordinary choices. */
function sampleFields(route: PriceRoute): FixedField[] {
  const names = [
    ...new Set(
      route.variants.flatMap((variant) => Object.keys(variant.values || {}))
    ),
  ].filter((name) => name !== 'video_resolution')
  return names.map((name) => {
    const published = route.specPrices?.fields.find(
      (field) => field.name === name
    )
    const values = new Set(
      route.variants
        .map((variant) => variant.values?.[name])
        .filter((value) => value != null)
    )
    return {
      name,
      label: published?.label || name,
      options: [...values].map((value) => ({
        value,
        label:
          published?.options.find((option) => option.value === value)?.label ||
          String(value),
      })),
    }
  })
}

/** Pick a specification, read what one result costs. */
function RouteEstimate(props: {
  route: PriceRoute
  type: ModelType
  onChange: (variant: number, values: Record<string, Scalar>) => void
}) {
  const { t } = useTranslation()
  const route = props.route
  const fixed = sampleFields(route)
  if (!route.fields.length && !fixed.length) return null
  const current = route.variants.find(
    (variant) => variant.index === route.variantIndex
  )
  const totals = route.rows
    .map((row) => row.estimate?.amount)
    .filter((value) => value != null)
  const low = Math.min(...totals)
  const high = Math.max(...totals)
  return (
    <div className='route-estimate'>
      <div className='route-estimate-fields'>
        {fixed.map((field) => (
          <PriceControl
            key={field.name}
            id={`${route.id}-${field.name}`}
            field={{
              ...field,
              type: 'select',
              value: current?.values?.[field.name] ?? null,
            }}
            onChange={(value) => {
              const wanted = { ...current?.values, [field.name]: value }
              const next =
                route.variants.find((variant) =>
                  fixed.every(
                    ({ name }) => variant.values?.[name] === wanted[name]
                  )
                ) ||
                route.variants.find(
                  (variant) => variant.values?.[field.name] === value
                )
              if (next) props.onChange(next.index, {})
            }}
          />
        ))}
        {route.fields.map((field) => (
          <PriceControl
            key={field.name}
            field={field}
            id={`${route.id}-${field.name}`}
            onChange={(value) =>
              props.onChange(route.variantIndex, {
                ...Object.fromEntries(
                  route.fields.map((item) => [item.name, item.value])
                ),
                [field.name]: value,
              })
            }
          />
        ))}
      </div>
      <p className='route-estimate-total' aria-live='polite'>
        <span>
          <Calculator aria-hidden className='size-3.5' />
          {t('Estimated per result')}
        </span>
        {totals.length ? (
          <span>
            <strong>
              {formatMarketAmount(low)}
              {high > low && `–${formatMarketAmount(high)}`}
            </strong>{' '}
            {t('credits')}
          </span>
        ) : (
          <span className='spec-price-none'>
            {t('This combination is not offered')}
          </span>
        )}
      </p>
    </div>
  )
}

/** A route's specification prices as plain text, one line per rate. */
function priceText(
  route: PriceRoute,
  t: (key: string) => string,
  unit: (unit: string) => string
): string[] {
  return (route.specPrices?.rows || []).flatMap((row) =>
    row.rates.map((rate) => {
      const name = [
        ...Object.entries(row.values).map(([field, value]) =>
          t(choiceLabel({ value, label: '' }, field))
        ),
        rate.label && t(RATE_LABELS[rate.label] || rate.label),
      ]
        .filter(Boolean)
        .join(' · ')
      const price = rate.min === rate.max ? rate.min : `${rate.min}–${rate.max}`
      return `${name || t('All specifications')}: ${price} ${t('credits')} / ${unit(rate.unit)}`
    })
  )
}

function RouteCard(props: {
  route: PriceRoute
  type: ModelType
  statisticsAvailable: boolean
  referenceOnly?: boolean
  keyModel?: string
  // A route whose SKU only repeats the model's name shows its label alone.
  modelName: string
  defaultOpen: boolean
  // With one route the panel above already says it all.
  showSpecs: boolean
  onChange: (variant: number, values: Record<string, Scalar>) => void
}) {
  const { t } = useTranslation()
  const route = props.route
  const unit = useBillingUnit(props.type)
  const start = routeStartingPrice(route)
  const available = route.available ?? !!route.rows.length
  const reasons: Record<string, string> = {
    disabled: 'Route disabled',
    paused: 'Temporarily paused',
    pricing: 'Price temporarily unavailable',
  }
  const successRate = props.statisticsAvailable ? route.successRate : null
  const specPrices = props.type === 'chat' ? undefined : route.specPrices
  const legacyPrices = route.rows.flatMap((row) =>
    row.tokenRates.length &&
    (props.type === 'chat' || row.estimate?.nativeUnit === 'tokens')
      ? row.tokenRates.map(
          (rate) =>
            `${t(row.name)} · ${t(RATE_LABELS[rate.label] || rate.label)}: ${amount(rate.amount)} ${t('credits')} / ${t('1M tokens')}`
        )
      : [
          `${t(row.name)}: ${amount(row.estimate?.nativeUnit === 'call' ? row.estimate.amount : row.estimate?.unitPrice)} ${t('credits')} / ${unit(row.estimate?.nativeUnit || '')}`,
        ]
  )
  return (
    <section
      className='market-route-card'
      data-available={available}
      aria-label={`${route.provider} ${route.sku}`}
    >
      <Collapsible defaultOpen={props.defaultOpen}>
        <div className='route-head'>
          <div className='route-head-name'>
            <div className='flex flex-wrap items-center gap-2'>
              <strong>{route.provider}</strong>
              <Badge variant={available ? 'secondary' : 'outline'}>
                {t(
                  available
                    ? 'Available'
                    : reasons[route.reason || ''] || 'Route unavailable'
                )}
              </Badge>
            </div>
            {route.sku !== props.modelName && (
              <p className='text-muted-foreground text-xs break-words'>
                {route.sku}
              </p>
            )}
            {props.showSpecs && (
              <RouteSpecLine route={route} type={props.type} />
            )}
          </div>
          <div className='route-head-price'>
            {start ? (
              <p>
                {start.unit === 'tokens' && start.input != null && (
                  <small>{t('Input')}</small>
                )}
                <strong>{formatMarketAmount(start.amount)}</strong>
                {start.unit === 'tokens' &&
                  start.input != null &&
                  start.output != null &&
                  start.output !== start.input && (
                    <small>
                      · {t('Output')} {formatMarketAmount(start.output)}
                    </small>
                  )}{' '}
                <small>
                  {t('credits')} / {unit(start.unit)}
                  {start.from && ` ${t('and up')}`}
                </small>
              </p>
            ) : (
              <p className='text-muted-foreground text-sm'>
                {t(
                  props.referenceOnly
                    ? 'Quoted per video before each task'
                    : 'Price temporarily unavailable'
                )}
              </p>
            )}
            <ul>
              <li>
                {t('Success rate (1h)')}{' '}
                <b>
                  {successRate == null ? '—' : `${successRate.toFixed(1)}%`}
                </b>{' '}
                <small>
                  {t('{{count}} samples', { count: route.samples })}
                </small>
              </li>
              <li
                title={
                  route.speed
                    ? t('{{count}} samples', { count: route.speed.samples })
                    : undefined
                }
              >
                {t(
                  props.type === 'chat' || route.speed?.metric === 'first_token'
                    ? 'Median first token (7d)'
                    : 'Median completion (7d)'
                )}{' '}
                <b>
                  {route.speed
                    ? `${(route.speed.p50Ms / 1000).toFixed(1)}s`
                    : t('No recent samples')}
                </b>
              </li>
            </ul>
          </div>
        </div>
        <div className='route-actions'>
          <CollapsibleTrigger className='route-toggle group/route'>
            {t('Specifications and full prices')}
            <ChevronDown
              aria-hidden
              className='size-4 transition-transform group-data-[panel-open]/route:rotate-180'
            />
          </CollapsibleTrigger>
          <div className='flex items-center gap-1.5'>
            <CopyButton
              size='sm'
              aria-label={t('Copy route prices')}
              value={[
                route.provider,
                route.sku,
                ...(props.referenceOnly
                  ? [
                      t(
                        'Reference prices for a 1-second video; request a live quote for your actual video.'
                      ),
                    ]
                  : []),
                ...(specPrices ? priceText(route, t, unit) : legacyPrices),
              ].join('\n')}
            />
            {props.keyModel && available && (
              <RouteKeyLink model={props.keyModel} routeId={route.id} />
            )}
          </div>
        </div>
        <CollapsibleContent>
          <div className='route-body'>
            {specPrices ? (
              <SpecPriceTable prices={specPrices} type={props.type} />
            ) : (
              <RateTable
                route={route}
                type={props.type}
                referenceOnly={props.referenceOnly}
              />
            )}
            <RouteEstimate
              route={route}
              type={props.type}
              onChange={props.onChange}
            />
            {props.type !== 'chat' && route.parameters && (
              <div className='route-id'>
                <code>route_id: {route.id}</code>
                <CopyButton
                  value={route.id}
                  size='sm'
                  aria-label={t('Copy route ID')}
                />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
export function ModelPrices(props: { model: string; routeKeys?: boolean }) {
  const { t, i18n } = useTranslation()
  const [selections, setSelections] = useState<PriceSelections>({})
  const [sort, setSort] = useState('price')
  const query = usePlatformPrices(props.model, selections)
  if (query.isLoading) {
    return <LoadingState message={t('Loading current prices...')} />
  }
  if (query.isError || !query.data) {
    return (
      <ErrorState
        title={t('Unable to load model prices')}
        description={t(
          'No outdated or estimated fallback prices are shown. Retry after the current price book becomes available.'
        )}
        onRetry={() => {
          setSelections({})
          void query.refetch()
        }}
      />
    )
  }
  const data = query.data
  const date = (value: string) => formatPriceBookDate(value, i18n.language)
  const orderedRoutes = [...data.routes].sort((left, right) => {
    if (sort === 'success') {
      return (right.successRate ?? -1) - (left.successRate ?? -1)
    }
    const a = routeStartingPrice(left),
      b = routeStartingPrice(right)
    if (!a || !b) return Number(!a) - Number(!b)
    return a.unit.localeCompare(b.unit) || a.amount - b.amount
  })

  return (
    <div className='space-y-5'>
      <SpecPanel model={data.model} routes={data.routes} />
      {!data.liveQuote && !data.statisticsAvailable && (
        <p role='status' className='text-muted-foreground text-sm'>
          {t(
            'Statistics are temporarily unavailable; prices are still available.'
          )}
        </p>
      )}
      <div className='route-toolbar'>
        <div className='flex flex-wrap items-center gap-2'>
          <h3>{t('Routes and prices')}</h3>
          <Badge variant='secondary'>
            {t('{{count}} routes', {
              count: data.routes.length + data.unavailable.length,
            })}
          </Badge>
          {data.unavailable.length > 0 && (
            <Badge variant='outline'>
              {t('{{count}} prices unavailable', {
                count: data.unavailable.length,
              })}
            </Badge>
          )}
          <span className='text-muted-foreground text-xs'>
            {t('Model success rate (1h)')}{' '}
            <b className='text-foreground tabular-nums'>
              {data.statisticsAvailable && data.successRate != null
                ? `${amount(Math.round(data.successRate * 10) / 10)}%`
                : '—'}
            </b>{' '}
            {t('{{count}} samples', { count: data.samples })}
          </span>
        </div>
        {orderedRoutes.length > 1 && (
          <Select
            value={sort}
            onValueChange={(value) => {
              if (value) setSort(value)
            }}
          >
            <SelectTrigger
              className='h-8 max-w-full text-xs'
              aria-label={t('Sort routes')}
            >
              <SelectValue>
                {t(
                  sort === 'success'
                    ? 'Success rate: high to low'
                    : 'Price: low to high (same unit)'
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='price'>
                {t('Price: low to high (same unit)')}
              </SelectItem>
              <SelectItem value='success'>
                {t('Success rate: high to low')}
              </SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>
      {data.liveQuote && (
        <p className='text-muted-foreground text-sm'>
          {t(
            'Reference prices for a 1-second video; request a live quote for your actual video.'
          )}
        </p>
      )}
      <div className='space-y-3'>
        {orderedRoutes.map((route, index) => (
          <RouteCard
            key={route.id}
            route={route}
            type={data.model.type}
            statisticsAvailable={data.statisticsAvailable}
            referenceOnly={data.liveQuote}
            keyModel={props.routeKeys ? props.model : undefined}
            modelName={data.model.name}
            defaultOpen={index === 0}
            showSpecs={orderedRoutes.length > 1}
            onChange={(variantIndex, values) =>
              setSelections((previous) => ({
                ...previous,
                [route.id]: { variantIndex, values },
              }))
            }
          />
        ))}
        {data.unavailable.map((route) => (
          <section key={route.id} className='space-y-3 rounded-2xl border p-5'>
            <strong>{route.provider}</strong>
            <p className='text-muted-foreground text-xs'>{route.sku}</p>
            <p className='text-muted-foreground text-sm'>
              {t('Price temporarily unavailable')}
            </p>
          </section>
        ))}
      </div>
      {data.liveQuote && (
        <p className='text-muted-foreground rounded-xl border p-6 text-sm'>
          {t(
            'Video HD is priced per video by duration, target resolution, frame rate and mode. Request /v1/media/quotes with your video to get the exact amount before creating the task; the final charge never exceeds that quote.'
          )}
        </p>
      )}
      {!data.liveQuote && !data.routes.length && !data.unavailable.length && (
        <p className='text-muted-foreground rounded-xl border p-6'>
          {t('No published route prices are available.')}
        </p>
      )}
      <footer className='bg-background/95 flex flex-wrap items-center justify-between gap-3 border-t py-4 text-xs backdrop-blur'>
        <div className='text-muted-foreground flex flex-wrap gap-x-6 gap-y-2'>
          <span className='basis-full'>
            {t(
              data.audience === 'account'
                ? 'Your account prices. Final server-authorized settlement is authoritative.'
                : 'Current site public prices. Sign in to see the prices applicable to your account.'
            )}
          </span>
          <span>
            {t(
              data.liveQuote ? 'Reference prices checked' : 'Daily price book'
            )}{' '}
            · {date(data.lockedAt)}
          </span>
          {!data.liveQuote && (
            <span>
              {t('Valid until')} · {date(data.validUntil)} · UTC+8
            </span>
          )}
        </div>
        <Button
          size='sm'
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className='size-3.5' />
          {t('Refresh')}
        </Button>
      </footer>
    </div>
  )
}
