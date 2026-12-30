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
import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

import { ROUTING_STRATEGY_LABELS as labels } from '../constants'
import type { ApiKeyFormValues } from '../lib/api-key-form'
import {
  newRoutingPolicy,
  changeRoutingStrategy,
  routingStrategies,
  routingDescriptions,
  routingDraftValid,
} from '../lib/routing-policy'
import type { KeyRoutingPolicy, RoutingStrategy } from '../types'
import { KeyRoutePicker } from './key-route-picker'
import { ModelRoutingRule } from './key-routing-settings'

import '@/styles/platform-market.css'
import '@/styles/key-routing.css'

export function ApiKeyRoutingEditor(props: {
  form: UseFormReturn<ApiKeyFormValues>
  models: string[]
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(1)
  const [draft, setDraft] = useState<KeyRoutingPolicy>(newRoutingPolicy)
  const [selected, setSelected] = useState<string[]>([])
  const [active, setActive] = useState('')
  const policy = props.form.watch('routing_policy')
  const custom = policy?.mode === 'custom'
  const selectedMode = custom ? 'custom' : policy?.default_strategy
  function begin() {
    const next = policy || newRoutingPolicy()
    const rules = custom ? next.model_rules : []
    const models = custom
      ? rules.map((r) => r.model)
      : props.form.getValues('model_limits')
    setDraft({
      ...next,
      version: 2,
      mode: 'custom',
      model_rules: rules,
      allowed_strategies: [next.default_strategy],
    })
    setSelected(models)
    setActive(models[0] || '')
    setStep(1)
    setOpen(true)
  }
  function choose(strategy: RoutingStrategy) {
    const next = changeRoutingStrategy(policy || newRoutingPolicy(), strategy)
    next.mode = 'automatic'
    next.model_rules = []
    props.form.setValue('routing_policy', next, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }
  function apply() {
    props.form.setValue('routing_policy', draft, {
      shouldDirty: true,
      shouldValidate: true,
    })
    setOpen(false)
  }
  const valid = routingDraftValid(draft, selected)
  return (
    <SideDrawerSection>
      <SideDrawerSectionHeader title={t('Routing strategy')} />
      <div
        className='key-strategy-grid'
        role='group'
        aria-label={t('Routing strategy')}
      >
        {[...routingStrategies, 'custom' as const].map((value) => (
          <Button
            key={value}
            type='button'
            variant='outline'
            className='key-strategy-card'
            aria-pressed={selectedMode === value}
            onClick={() => (value === 'custom' ? begin() : choose(value))}
          >
            <span className='key-strategy-indicator' aria-hidden />
            <span>
              <strong>
                {t(value === 'custom' ? 'Custom routes' : labels[value])}
              </strong>
              <small>{t(routingDescriptions[value])}</small>
            </span>
          </Button>
        ))}
      </div>
      {!policy && (
        <p className='text-muted-foreground text-xs'>
          {t('Keep existing routing behavior')}
        </p>
      )}
      {custom && (
        <div className='grid gap-2'>
          {policy.model_rules.map((rule) => (
            <div
              key={rule.model}
              className='flex flex-wrap justify-between gap-2 rounded-lg border px-3 py-2 text-xs'
            >
              <strong className='break-all'>{rule.model}</strong>
              <span>
                {t('{{count}} routes selected', {
                  count: rule.route_ids?.length || 0,
                })}{' '}
                ·{' '}
                {t(
                  rule.route_order === 'manual'
                    ? 'Use manual route order'
                    : labels[rule.default_strategy]
                )}
              </span>
            </div>
          ))}
        </div>
      )}
      {policy && (
        <div className={sideDrawerSwitchItemClassName()}>
          <div className='flex flex-col gap-0.5'>
            <Label htmlFor='key-allow-pinned-routes' className='text-sm'>
              {t('Let requests choose a route')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t(
                'A request that sends route_id stays on that route and never switches to another.'
              )}
            </p>
          </div>
          <Switch
            id='key-allow-pinned-routes'
            checked={policy.allow_fixed_routes}
            onCheckedChange={(checked) =>
              props.form.setValue(
                'routing_policy',
                { ...policy, allow_fixed_routes: checked },
                { shouldDirty: true }
              )
            }
          />
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        // A stray click beside the dialog must not throw away the models and routes picked so far.
        disablePointerDismissal
        title={t('Custom model routing')}
        description={t(
          'Apply configuration, then save the key to activate changes.'
        )}
        contentClassName='key-routing-dialog'
        bodyClassName='key-routing-dialog-body'
        footer={
          <>
            <span className='text-muted-foreground mr-auto text-xs'>
              {t('{{count}} models selected', { count: selected.length })}
              {!valid && ` · ${t('Select at least one route for each model')}`}
            </span>
            <Button
              type='button'
              variant='outline'
              onClick={() => (step === 2 ? setStep(1) : setOpen(false))}
            >
              {t(step === 2 ? 'Back' : 'Cancel')}
            </Button>
            {step === 1 ? (
              <Button
                type='button'
                disabled={!valid}
                onClick={() => setStep(2)}
              >
                {t('Next: routing order')}
              </Button>
            ) : (
              <Button type='button' disabled={!valid} onClick={apply}>
                {t('Apply configuration')}
              </Button>
            )}
          </>
        }
      >
        <div className='key-routing-steps'>
          <span data-active={step === 1}>1. {t('Models and routes')}</span>
          <span data-active={step === 2}>2. {t('Routing order')}</span>
        </div>
        {step === 1 ? (
          <KeyRoutePicker
            policy={draft}
            models={selected}
            eligible={props.models.map((model) =>
              model.replace(/^platform-media:/, '')
            )}
            activeModel={active}
            onActiveModel={setActive}
            onChange={(next, models) => {
              setDraft(next)
              setSelected(models)
            }}
          />
        ) : (
          <div className='grid gap-4 lg:grid-cols-2'>
            {selected.map((model) => (
              <ModelRoutingRule
                key={model}
                model={model}
                policy={draft}
                onChange={setDraft}
              />
            ))}
          </div>
        )}
        <p className='text-muted-foreground mt-4 text-xs'>
          {t(
            'Unavailable routes are skipped. If no selected route works, the request fails without using an unselected route.'
          )}
        </p>
      </Dialog>
    </SideDrawerSection>
  )
}
