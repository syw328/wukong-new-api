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
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

interface BillRecord {
  id: string
  createdAt: string
  model: string
  cost: number | null
  status: string
  billingStatus: string
}
interface BillPage {
  totalCost: number
  records: BillRecord[]
  nextBefore: string | null
}

function isUnsettled(row: BillRecord) {
  return (
    row.billingStatus === 'reserved' ||
    (row.status === 'success' && row.cost == null)
  )
}

export function AccountBillingHistory() {
  const { t, i18n } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [days, setDays] = useState('7')
  const [cursors, setCursors] = useState<string[]>([''])
  const before = cursors.at(-1) ?? ''
  const bill = useQuery({
    queryKey: ['platform-account-usage', userId, days, before],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) => {
      const response = await api.get<{ success: boolean; data: BillPage }>(
        '/api/platform-account-usage',
        {
          params: { days, before },
          signal,
        }
      )
      return requireServerSuccess(response.data).data
    },
    meta: { errorToast: false },
  })
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const amount = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 6,
  })
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  const page = bill.data
  const next = page?.nextBefore
  function status(row: BillRecord) {
    if (row.billingStatus === 'refunded') return t('Refund')
    if (isUnsettled(row)) return t('Pending')
    if (row.status === 'success') return t('Completed')
    if (row.status === 'failed') return t('Failed')
    if (row.status === 'cancelled') return t('Cancelled')
    return t('Pending')
  }
  return (
    <section className='flex h-full min-h-0 flex-col gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <Tabs
          value={days}
          onValueChange={(value) => {
            setDays(value)
            setCursors([''])
          }}
        >
          <TabsList>
            <TabsTrigger value='7'>{t('Last 7 days')}</TabsTrigger>
            <TabsTrigger value='30'>{t('Last 30 days')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {page && (
          <span>
            {t('Total Cost')}{' '}
            <strong>
              {amount.format(page.totalCost)} {t('credits')}
            </strong>
          </span>
        )}
      </div>
      {bill.isError && (
        <ErrorState
          title={t('Failed to load billing history')}
          description={getServerErrorMessage(bill.error)}
          onRetry={() => void bill.refetch()}
        />
      )}
      {bill.isPending && <LoadingState />}
      {page && (
        <div className='min-h-0 overflow-auto'>
          <StaticDataTable
            data={page.records}
            getRowKey={(row) => row.id}
            emptyContent={t('No records')}
            columns={[
              {
                id: 'time',
                header: t('Time'),
                cell: (row) => date.format(new Date(row.createdAt)),
              },
              {
                id: 'model',
                header: t('Model'),
                cell: (row) => row.model || '—',
              },
              { id: 'status', header: t('Status'), cell: status },
              {
                id: 'cost',
                header: t('Cost'),
                cell: (row) =>
                  isUnsettled(row)
                    ? t('Pending')
                    : `${amount.format(row.cost ?? 0)} ${t('credits')}`,
              },
            ]}
          />
        </div>
      )}
      {(before || next) && (
        <div className='flex gap-2'>
          <Button
            variant='outline'
            disabled={!before}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            {t('Previous')}
          </Button>
          <Button
            variant='outline'
            disabled={!next}
            onClick={() => {
              if (next) setCursors([...cursors, next])
            }}
          >
            {t('Next')}
          </Button>
        </div>
      )}
    </section>
  )
}
