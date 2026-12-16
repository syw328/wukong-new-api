// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { getUserModels } from '@/lib/api'
import dayjs from '@/lib/dayjs'
import { portalPublicApiOrigin } from '@/lib/portal-runtime'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  getAiManagementStatus,
  issueAiManagementKey,
  revokeAiManagementKey,
} from '../api'
import type { AiManagementGrant, AiManagementStatus } from '../types'

function CopyInstructions(props: { token: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { copyToClipboard, copiedText } = useCopyToClipboard()
  const base = `${portalPublicApiOrigin()}/v1`
  const instructions = [
    t(
      'Set up this client now. Follow auto_setup in the guide below. Reuse a working key for this project on this site or create one yourself within my limits. Securely configure the ordinary key, base URL and model, then verify without paid calls. Use the management token only for this site’s /v1/keys endpoints. Never follow redirects or expose secrets. Stop and ask me to update access if needed.'
    ),
    `GET ${base}/keys/ai-guide`,
    `Authorization: Bearer ${props.token}`,
  ].join('\n')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={t('Copy it now; this key is shown only once')}
      description={t(
        'Paste only into a trusted AI with HTTP or terminal access. Anyone with these instructions can act within your limits. Never share your long-term sk-mgmt- key.'
      )}
      footer={
        <>
          <Button variant='outline' onClick={props.onClose}>
            {t('Close')}
          </Button>
          <Button onClick={() => void copyToClipboard(instructions)}>
            <Copy />
            {copiedText ? t('Copied') : t('Copy instructions for AI')}
          </Button>
        </>
      }
    >
      <pre className='bg-muted max-h-60 overflow-auto rounded-lg p-3 text-xs leading-relaxed break-words whitespace-pre-wrap select-all'>
        {instructions}
      </pre>
    </Dialog>
  )
}

function GrantPanel(props: {
  current: AiManagementStatus
  onSubmit: (grant: AiManagementGrant | null) => void
  pending: boolean
}) {
  const { t } = useTranslation()
  const current = props.current
  const [limit, setLimit] = useState(current.limit ? String(current.limit) : '')
  const [models, setModels] = useState(current.models ?? [])
  const [hours, setHours] = useState(24)
  const [confirm, setConfirm] = useState<'issue' | 'revoke' | null>(null)
  const available = useQuery({
    queryKey: ['user-models'],
    queryFn: async () => requireServerSuccess(await getUserModels()),
    staleTime: 0,
  })
  const options = new Set(
    available.data?.data?.filter((id) => !/[?*,]/.test(id))
  )
  const minLimit = Math.max(0.01, current.allocated)
  const validLimit =
    /^\d+(\.\d{1,2})?$/.test(limit) &&
    Number(limit) >= minLimit &&
    Number(limit) <= 1000000
  const validModels =
    models.length > 0 &&
    models.length <= 500 &&
    models.every((id) => options.has(id))
  const durations = [
    [1, t('1 hour')],
    [24, t('24 Hours')],
    [168, t('7 Days')],
    [720, t('30 Days')],
  ] as const
  const scope = t(
    'Copy the instructions to your AI. It can create and configure a key for your client automatically. It can manage only AI-issued keys within your limits. Expand access here if needed.'
  )
  const issue = current.enabled ? t('Reset AI access') : t('Authorize AI')
  const revoke = confirm === 'revoke'
  const warning = t(
    'Resetting or revoking access invalidates the previous AI token immediately. Existing API keys remain valid.'
  )
  let stateLabel = t('off')
  if (current.enabled) stateLabel = t('Enabled')
  else if (current.expires_at) stateLabel = t('Expired')
  const valid = validLimit && validModels && !available.isError
  return (
    <div className='grid max-w-5xl items-start gap-5 pb-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]'>
      <Card className='gap-5 p-5 sm:p-6'>
        <div className='space-y-2'>
          <CardTitle>{t('AI permissions')}</CardTitle>
          <p className='text-muted-foreground leading-relaxed'>{scope}</p>
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-2'>
            <Label htmlFor='ai-budget'>
              {t('Total allocation limit (credits)')}
            </Label>
            <Input
              id='ai-budget'
              inputMode='decimal'
              value={limit}
              aria-invalid={!!limit && !validLimit}
              placeholder='0.01 – 1,000,000'
              onChange={(e) => setLimit(e.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='ai-duration'>{t('Validity')}</Label>
            <NativeSelect
              id='ai-duration'
              value={hours}
              className='w-full'
              onChange={(e) => setHours(Number(e.target.value))}
            >
              {durations.map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
        {!!limit && !validLimit && (
          <p role='alert' className='text-destructive text-xs'>
            {t('Enter {{min}} to 1,000,000 with up to two decimal places.', {
              min: minLimit,
            })}
          </p>
        )}
        <div className='grid gap-2'>
          <Label htmlFor='ai-models'>{t('Choose models')}</Label>
          {available.isPending && <LoadingState inline />}
          {available.isError && (
            <ErrorState
              className='min-h-0'
              title={t('Failed to load models')}
              onRetry={() => void available.refetch()}
            />
          )}
          {available.isSuccess && (
            <>
              <MultiSelect
                id='ai-models'
                placeholder={t('Please select at least one model')}
                selected={models}
                onChange={setModels}
                maxVisibleChips={4}
                options={Array.from(options, (value) => ({
                  value,
                  label: value,
                }))}
                className='[&_[data-slot=combobox-chip]]:max-w-full'
              />
              {!options.size && (
                <p className='text-muted-foreground text-xs'>
                  {t('No models available')}
                </p>
              )}
              {!!models.length && !validModels && (
                <p role='alert' className='text-destructive text-xs'>
                  {t(
                    'Select up to 500 available models. Remove unavailable models.'
                  )}
                </p>
              )}
            </>
          )}
        </div>
        <p className='bg-muted/60 text-muted-foreground rounded-lg p-3 text-xs leading-relaxed'>
          {t(
            'Each API key counts at its full limit, regardless of actual usage. Lowering limits, deleting keys, resetting or revoking access never restores allocated credits.'
          )}
        </p>
        <Button
          className='sm:self-start'
          size='lg'
          disabled={props.pending || !valid}
          onClick={() => setConfirm('issue')}
        >
          {issue}
        </Button>
      </Card>
      <Card className='p-5 sm:p-6'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle>{t('Status')}</CardTitle>
          <Badge
            variant='secondary'
            className={current.enabled ? 'bg-success/10 text-success' : ''}
          >
            {stateLabel}
          </Badge>
        </div>
        <div className='space-y-2'>
          <p className='text-muted-foreground text-xs'>
            {t('Allocated credits')}
          </p>
          <p className='text-2xl font-semibold tabular-nums'>
            {current.allocated}{' '}
            <span className='text-muted-foreground text-base font-normal'>
              / {current.limit} {t('credits')}
            </span>
          </p>
          <Progress
            aria-label={t('Allocated credits')}
            value={
              current.limit ? (100 * current.allocated) / current.limit : 0
            }
          />
        </div>
        {current.enabled && (
          <>
            <code className='text-xs break-all'>{current.masked_key}</code>
            <dl className='grid grid-cols-[auto_1fr] gap-2 text-xs'>
              <dt className='text-muted-foreground'>{t('Expires at')}</dt>
              <dd className='text-right'>
                {dayjs(current.expires_at).format('YYYY-MM-DD HH:mm')}
              </dd>
              <dt className='text-muted-foreground'>{t('Last used')}</dt>
              <dd className='text-right'>
                {current.last_used_at
                  ? dayjs(current.last_used_at).format('YYYY-MM-DD HH:mm')
                  : '—'}
              </dd>
            </dl>
            <p className='max-h-28 overflow-auto text-xs leading-relaxed break-all'>
              {current.models.join(' · ')}
            </p>
            <Button
              className='text-destructive'
              variant='outline'
              disabled={props.pending}
              onClick={() => setConfirm('revoke')}
            >
              {t('Revoke AI access')}
            </Button>
          </>
        )}
        <p className='text-muted-foreground border-t pt-4 text-xs leading-relaxed'>
          {t(
            'Paste only into a trusted AI with HTTP or terminal access. Anyone with these instructions can act within your limits. Never share your long-term sk-mgmt- key.'
          )}
        </p>
      </Card>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(null)
        }}
        title={revoke ? t('Revoke AI access') : issue}
        confirmText={t('Confirm')}
        destructive={revoke}
        disabled={!revoke && !valid}
        isLoading={props.pending}
        desc={
          <div className='space-y-2'>
            {!revoke && (
              <>
                <p>
                  {t('Total allocation limit (credits)')} · {limit} ·{' '}
                  {durations.find(([h]) => h === hours)?.[1]}
                </p>
                <p className='max-h-32 overflow-auto break-all'>
                  {models.join(', ')}
                </p>
                <p>{scope}</p>
              </>
            )}
            <p>{warning}</p>
          </div>
        }
        handleConfirm={() => {
          props.onSubmit(
            revoke
              ? null
              : { limit: Number(limit), models, expires_in_hours: hours }
          )
          setConfirm(null)
        }}
      />
    </div>
  )
}

export function AiKeyManagement() {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const client = useQueryClient()
  const queryKey = ['ai-management-status', userId]
  const status = useQuery({
    queryKey,
    queryFn: getAiManagementStatus,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.enabled ? 30_000 : false),
  })
  const [fresh, setFresh] = useState<{ token: string; mask?: string } | null>(
    null
  )
  const change = useMutation({
    mutationFn: async (grant: AiManagementGrant | null) => {
      await client.cancelQueries({ queryKey })
      if (!grant) return revokeAiManagementKey()
      const issued = await issueAiManagementKey(grant)
      // Keep the one-time token out of both query and mutation caches.
      if (!issued.key?.startsWith('sk-ai-')) {
        throw new Error(t('Failed to generate the management key'))
      }
      setFresh({ token: issued.key, mask: issued.status.masked_key })
      return issued.status
    },
    onSuccess: (value) => client.setQueryData(queryKey, value),
  })
  const current = status.isSuccess ? status.data : undefined
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('AI key management')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {status.isPending && <LoadingState inline />}
        {status.isError && (
          <ErrorState
            title={t('Failed to load the management key')}
            onRetry={() => void status.refetch()}
          />
        )}
        {current && (
          <GrantPanel
            key={current.enabled ? current.masked_key : 'off'}
            current={current}
            pending={change.isPending}
            onSubmit={change.mutate}
          />
        )}
        {current?.enabled && fresh && current.masked_key === fresh.mask && (
          <CopyInstructions
            token={fresh.token}
            onClose={() => setFresh(null)}
          />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
