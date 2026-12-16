// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
import {
  ClaudeCode,
  Codex,
  Cursor,
  GeminiCLI,
  OpenClaw,
  Trae,
} from '@lobehub/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Check,
  ClipboardCopy,
  Loader2,
  MessageCircle,
  Power,
  ScrollText,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import dayjs from '@/lib/dayjs'
import { portalPublicApiOrigin } from '@/lib/portal-runtime'
import { useAuthStore } from '@/stores/auth-store'

import {
  getAiManagementStatus,
  issueAiManagementKey,
  revokeAiManagementKey,
} from '../api'
import channelsIcon from '../assets/ai-channels.webp'
import clientIcon from '../assets/ai-client.webp'
import heroImage from '../assets/ai-hero.webp'
import limitsIcon from '../assets/ai-limits.webp'
import overviewIcon from '../assets/ai-overview.webp'
import strategyIcon from '../assets/ai-strategy.webp'
import toggleIcon from '../assets/ai-toggle.webp'
import type { ManagementKeyStatus } from '../types'

const clients = [
  ['Claude Code', ClaudeCode.Avatar],
  ['Codex', Codex.Avatar],
  ['Cursor', Cursor.Avatar],
  ['Gemini CLI', GeminiCLI.Avatar],
  ['OpenClaw', OpenClaw.Avatar],
  ['Trae', Trae.Avatar],
] as const

// Each ability shows what the AI does and one sentence the owner can say.
const abilities = [
  {
    icon: clientIcon,
    title: 'Set up your tools',
    body: 'Creates a key and fills it into Claude Code, Codex, Cursor and other clients.',
    say: 'Set up a key for my Cursor',
  },
  {
    icon: strategyIcon,
    title: 'Switch priority',
    body: 'Price first, speed first, success rate first or balanced, for any key.',
    say: 'Switch all my keys to price first',
  },
  {
    icon: channelsIcon,
    title: 'Pick channels',
    body: 'Compares the price, speed and success rate of every channel and keeps the ones you want, in your order.',
    say: 'Use only the two cheapest channels for gpt-image-2',
  },
  {
    icon: limitsIcon,
    title: 'Limit models and spending',
    body: 'Sets which models a key may call, its credit cap, allowed IPs and expiry.',
    say: 'Let this key use Claude only, up to 100 credits',
  },
  {
    icon: toggleIcon,
    title: 'Rename, pause, delete',
    body: 'Pauses keys you are not using and tidies names. It asks before deleting.',
    say: 'Pause the key named test',
  },
  {
    icon: overviewIcon,
    title: 'Explain your setup',
    body: 'Lists every key with its priority, channels, models and remaining quota.',
    say: 'Which keys do I have and how is each one set up?',
  },
] as const

const steps = [
  ['Copy', 'Click the button once. It keeps working until you turn it off.'],
  [
    'Paste to your AI',
    'Any AI that can run commands or browse: Claude Code, Codex, Cursor, OpenClaw and more.',
  ],
  [
    'Say what you want',
    'In plain words. It changes the settings and tells you what changed.',
  ],
] as const

function useInstructions() {
  const { t } = useTranslation()
  const origin = portalPublicApiOrigin()
  return (token: string) =>
    t(
      'Please manage my API keys on {{host}} for me: create keys, set the priority (price, speed or success rate), choose channels, and limit models and spending.\nRead the manual first, then follow it:\ncurl -s {{base}}/keys/ai-guide -H "Authorization: Bearer {{token}}"\nThis management key works only on {{origin}}. Keep it secret and never paste it anywhere else.\nIf I have not said what to do yet, start by listing my keys and how each one is set up.',
      {
        host: new URL(origin).host,
        base: `${origin}/v1`,
        origin,
        token,
        // Plain text for the clipboard, never HTML.
        interpolation: { escapeValue: false },
      }
    )
}

function ClientStrip() {
  const { t } = useTranslation()
  return (
    <div className='flex flex-wrap items-center gap-3'>
      <span className='text-muted-foreground text-xs'>{t('Works with')}</span>
      <ul className='flex flex-wrap items-center gap-2'>
        {clients.map(([name, Icon]) => (
          <li
            key={name}
            title={name}
            className='ring-border/60 bg-background rounded-xl ring-1 transition-transform hover:-translate-y-0.5'
          >
            <Icon size={30} aria-label={name} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function CopiedPanel(props: { text: string; copied: boolean }) {
  const { t } = useTranslation()
  const reduce = useReducedMotion()
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className='bg-background/80 rounded-2xl border p-4 shadow-sm backdrop-blur'
      role='status'
    >
      <div className='flex items-start justify-between gap-3'>
        <div className='flex items-start gap-2.5'>
          <span
            className={
              props.copied
                ? 'bg-success/15 text-success mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full'
                : 'bg-warning/15 text-warning mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full'
            }
          >
            {props.copied ? (
              <Check className='size-3.5' />
            ) : (
              <ClipboardCopy className='size-3.5' />
            )}
          </span>
          <div>
            <p className='text-sm font-medium'>
              {props.copied
                ? t('Copied. Paste it to your AI.')
                : t('Your browser blocked automatic copying. Copy it here.')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t('It is shown only now. Next time, just copy a new one.')}
            </p>
          </div>
        </div>
        <CopyButton
          value={props.text}
          size='sm'
          aria-label={t('Copy instructions for AI')}
        />
      </div>
      <pre className='bg-muted/60 text-muted-foreground mt-3 max-h-40 overflow-auto rounded-xl p-3 text-xs leading-relaxed break-words whitespace-pre-wrap select-all'>
        {props.text}
      </pre>
    </motion.div>
  )
}

function Hero(props: {
  status: ManagementKeyStatus
  queryKey: readonly unknown[]
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const build = useInstructions()
  const { copyToClipboard, copiedText } = useCopyToClipboard({
    notify: false,
  })
  const [fresh, setFresh] = useState<{ text: string; copied: boolean }>()
  const [confirmOff, setConfirmOff] = useState(false)
  const issue = useMutation({
    // The full key lives only in this component, never in a query or mutation cache.
    mutationFn: async () => {
      const result = await issueAiManagementKey()
      const text = build(result.key)
      setFresh({ text, copied: await copyToClipboard(text) })
      return result.status
    },
    onSuccess: (status) => client.setQueryData(props.queryKey, status),
  })
  const revoke = useMutation({
    mutationFn: revokeAiManagementKey,
    onSuccess: (status) => {
      setFresh(undefined)
      setConfirmOff(false)
      client.setQueryData(props.queryKey, status)
    },
  })
  const on = props.status.enabled
  let label = t('Copy for my AI')
  if (issue.isPending) label = t('Preparing…')
  else if (copiedText) label = t('Copied')
  return (
    <section className='bg-card relative overflow-hidden rounded-3xl border shadow-xs'>
      <div
        aria-hidden
        className='bg-primary/15 pointer-events-none absolute -top-24 right-0 size-96 rounded-full blur-3xl'
      />
      <div className='relative grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:p-10'>
        <div className='flex min-w-0 flex-col gap-5'>
          <span className='bg-primary/10 text-primary inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium'>
            <Sparkles className='size-3.5' />
            {t('Just say it')}
          </span>
          <div className='space-y-3'>
            <h2 className='text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-3xl'>
              {t(
                'Paste one message to your AI. It sets up your keys and channels.'
              )}
            </h2>
            <p className='text-muted-foreground max-w-xl leading-relaxed text-pretty'>
              {t(
                'Then just say "switch everything to price first" or "use only the two cheapest channels for gpt-image-2". It calls the API and changes the settings for you, no more clicking through forms.'
              )}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-3'>
            <Button
              size='lg'
              className='shadow-primary/30 h-12 rounded-full px-6 text-base shadow-lg transition-transform hover:-translate-y-0.5 active:translate-y-0'
              disabled={issue.isPending || revoke.isPending}
              onClick={() => issue.mutate()}
            >
              {issue.isPending && <Loader2 className='animate-spin' />}
              {!issue.isPending && copiedText && <Check />}
              {!issue.isPending && !copiedText && <ClipboardCopy />}
              {label}
            </Button>
            {on && (
              <Button
                variant='ghost'
                className='text-muted-foreground hover:text-destructive'
                disabled={revoke.isPending}
                onClick={() => setConfirmOff(true)}
              >
                <Power />
                {t('Turn off')}
              </Button>
            )}
          </div>
          <p className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
            {on ? (
              <>
                <span className='bg-success size-2 rounded-full' />
                <span className='text-foreground font-medium'>{t('On')}</span>
                <span>·</span>
                <span>
                  {props.status.last_used_at
                    ? t('Last used {{time}}', {
                        time: dayjs(props.status.last_used_at).format(
                          'YYYY-MM-DD HH:mm'
                        ),
                      })
                    : t('Not used yet')}
                </span>
                <span>·</span>
                <code>{props.status.masked_key}</code>
                <span className='basis-full'>
                  {t(
                    'Copying again issues a new one; the copy you gave out before stops working.'
                  )}
                </span>
              </>
            ) : (
              t('One click is enough. It stays valid until you turn it off.')
            )}
          </p>
          {fresh && <CopiedPanel text={fresh.text} copied={fresh.copied} />}
          <ClientStrip />
        </div>
        <img
          src={heroImage}
          alt=''
          width={880}
          height={676}
          className='mx-auto hidden w-full max-w-md drop-shadow-xl select-none sm:block'
          draggable={false}
        />
      </div>
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={t('Turn off AI key management?')}
        desc={t(
          'The copy you gave to your AI stops working at once. Your API keys and their settings stay as they are.'
        )}
        confirmText={t('Turn off')}
        destructive
        isLoading={revoke.isPending}
        handleConfirm={() => revoke.mutate()}
      />
    </section>
  )
}

function Abilities() {
  const { t } = useTranslation()
  return (
    <section aria-labelledby='ai-abilities' className='space-y-4'>
      <h3 id='ai-abilities' className='text-lg font-semibold'>
        {t('What it can do for you')}
      </h3>
      <ul className='grid gap-4 sm:grid-cols-2 xl:grid-cols-3'>
        {abilities.map((item) => (
          <li
            key={item.title}
            className='group bg-card hover:border-primary/40 flex flex-col gap-3 rounded-2xl border p-5 shadow-xs transition-all hover:-translate-y-0.5 hover:shadow-md'
          >
            <div className='flex items-center gap-3'>
              <img
                src={item.icon}
                alt=''
                width={56}
                height={56}
                loading='lazy'
                className='size-14 shrink-0 transition-transform group-hover:scale-105'
              />
              <h4 className='font-semibold'>{t(item.title)}</h4>
            </div>
            <p className='text-muted-foreground text-sm leading-relaxed'>
              {t(item.body)}
            </p>
            <p className='bg-primary/5 text-foreground mt-auto flex items-start gap-2 rounded-xl px-3 py-2 text-sm'>
              <MessageCircle className='text-primary mt-0.5 size-4 shrink-0' />
              <span>“{t(item.say)}”</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Steps() {
  const { t } = useTranslation()
  return (
    <section aria-labelledby='ai-steps' className='space-y-4'>
      <h3 id='ai-steps' className='text-lg font-semibold'>
        {t('Three steps')}
      </h3>
      <ol className='grid gap-4 md:grid-cols-3'>
        {steps.map(([title, body], index) => (
          <li key={title} className='bg-card flex gap-4 rounded-2xl border p-5'>
            <span className='bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold'>
              {index + 1}
            </span>
            <div className='space-y-1'>
              <p className='font-medium'>{t(title)}</p>
              <p className='text-muted-foreground text-sm leading-relaxed'>
                {t(body)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Safety() {
  const { t } = useTranslation()
  const items = [
    [
      ShieldCheck,
      t('Keys only'),
      t('It cannot see your balance, top up, or call models with it.'),
    ],
    [
      Power,
      t('Off anytime'),
      t(
        'One click turns it off, and the copy you gave out stops working at once.'
      ),
    ],
    [
      ScrollText,
      t('Every change is logged'),
      t('Each change your AI makes is recorded in the audit log.'),
    ],
  ] as const
  return (
    <section
      aria-label={t('Safety')}
      className='bg-muted/40 grid gap-4 rounded-2xl border p-5 md:grid-cols-3'
    >
      {items.map(([Icon, title, body]) => (
        <div key={title} className='flex gap-3'>
          <Icon className='text-primary mt-0.5 size-5 shrink-0' />
          <div className='space-y-1'>
            <p className='text-sm font-medium'>{title}</p>
            <p className='text-muted-foreground text-sm leading-relaxed'>
              {body}
            </p>
          </div>
        </div>
      ))}
      <Link
        to='/usage-logs/audit'
        className='text-primary text-sm underline-offset-4 hover:underline md:col-span-3'
      >
        {t('View the audit log')}
      </Link>
    </section>
  )
}

export function AiKeyManagement() {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const queryKey = ['ai-management-status', userId] as const
  const status = useQuery({
    queryKey,
    queryFn: getAiManagementStatus,
    staleTime: 0,
  })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Let AI manage keys')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-6xl flex-col gap-8 pb-10'>
          {status.isPending && <LoadingState inline />}
          {status.isError && (
            <ErrorState
              title={t('Failed to load')}
              onRetry={() => void status.refetch()}
            />
          )}
          {status.isSuccess && (
            <Hero status={status.data} queryKey={queryKey} />
          )}
          <Abilities />
          <Steps />
          <Safety />
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
