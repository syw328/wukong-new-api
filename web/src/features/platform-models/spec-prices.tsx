// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { useTranslation } from 'react-i18next'

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { RATE_LABELS, useBillingUnit } from './billing-units'
import { formatMarketAmount } from './helpers'
import { choiceLabel, priceTable, specLabel, type PriceTable } from './specs'
import type { ModelType, SpecPrices, SpecRate } from './types'

// A route with dozens of sizes priced alike names the first few and the number.
const LABEL_LIMIT = 4

function rateAmount(rate: SpecRate): string {
  const low = formatMarketAmount(rate.min)
  const high = formatMarketAmount(rate.max)
  return low === high ? low : `${low}–${high}`
}

/** Seedance-style routes bill input and output tokens at one rate: say it once. */
function distinctRates(rates: SpecRate[]): SpecRate[] {
  const input = rates.find((rate) => rate.label === 'input')
  const output = rates.find((rate) => rate.label === 'output')
  if (input && output && input.min === output.min && input.max === output.max) {
    return [
      { ...input, label: '' },
      ...rates.filter((rate) => rate !== input && rate !== output),
    ]
  }
  return rates.length === 1 ? [{ ...rates[0], label: '' }] : rates
}

function RateCell(props: {
  rates: SpecRate[]
  showUnit: boolean
  type: ModelType
}) {
  const { t } = useTranslation()
  const unit = useBillingUnit(props.type)
  if (!props.rates.length) {
    return <span className='spec-price-none'>{t('Not offered')}</span>
  }
  return (
    <span className='spec-price'>
      {distinctRates(props.rates).map((rate) => (
        <span key={`${rate.unit}:${rate.label}`}>
          {rate.label && (
            <small>{t(RATE_LABELS[rate.label] || rate.label)}</small>
          )}
          <b>{rateAmount(rate)}</b>
          {props.showUnit && <small>/ {unit(rate.unit)}</small>}
        </span>
      ))}
    </span>
  )
}

function rowLabel(labels: string[], more: (count: number) => string): string {
  return labels.length > LABEL_LIMIT
    ? `${labels.slice(0, LABEL_LIMIT).join('、')} ${more(labels.length)}`
    : labels.join('、')
}

function Tiles(props: {
  table: PriceTable
  type: ModelType
  showUnit: boolean
}) {
  const { t } = useTranslation()
  return (
    <ul
      className='spec-price-tiles'
      data-single={props.table.rows.length === 1 || undefined}
    >
      {props.table.rows.map((row) => {
        const label = rowLabel(
          row.labels.map((item) => t(item)),
          (count) => t('{{count}} options in total', { count })
        )
        return (
          <li key={row.key} title={row.labels.join('、')}>
            <span>{label || t('Same price for all specifications')}</span>
            <RateCell
              rates={row.cells[0]}
              type={props.type}
              showUnit={props.showUnit}
            />
          </li>
        )
      })}
    </ul>
  )
}

/** What each specification of a route costs, all at once. */
export function SpecPriceTable(props: { prices: SpecPrices; type: ModelType }) {
  const { t } = useTranslation()
  const unit = useBillingUnit(props.type)
  const table = priceTable(props.prices)
  const rates = props.prices.rows.flatMap((row) => row.rates)
  if (!rates.length) {
    return (
      <p className='text-muted-foreground text-sm'>
        {t('Price temporarily unavailable')}
      </p>
    )
  }
  const units = [...new Set(rates.map((rate) => rate.unit))]
  const column = table.column
  return (
    <div className='spec-prices'>
      <div className='spec-prices-head'>
        <h4>{t('Prices by specification')}</h4>
        {units.length === 1 && (
          <span>
            {t('credits')} / {unit(units[0])}
          </span>
        )}
      </div>
      {column ? (
        <div className='spec-price-matrix'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {table.rowFields
                    .map((field) => t(specLabel(field.name, field.label)))
                    .join(' · ')}
                </TableHead>
                {column.options.map((option) => (
                  <TableHead key={String(option.value)}>
                    {t(choiceLabel(option, column.name))}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell title={row.labels.join('、')}>
                    {rowLabel(
                      row.labels.map((item) => t(item)),
                      (count) => t('{{count}} options in total', { count })
                    )}
                  </TableCell>
                  {row.cells.map((cell, index) => (
                    <TableCell key={String(column.options[index].value)}>
                      <RateCell
                        rates={cell}
                        type={props.type}
                        showUnit={units.length > 1}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Tiles table={table} type={props.type} showUnit={units.length > 1} />
      )}
      {rates.some((rate) => rate.min !== rate.max) && (
        <p className='spec-prices-note'>
          {t(
            'A range means the route has several upstream channels; the quote before each task gives the exact price.'
          )}
        </p>
      )}
      {!props.prices.complete && (
        <p className='spec-prices-note'>
          {t(
            'Only part of the specifications is listed; request a quote for the rest.'
          )}
        </p>
      )}
    </div>
  )
}
