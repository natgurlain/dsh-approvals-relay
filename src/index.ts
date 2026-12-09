/**
 * `@natgurlain/dsh-approvals-relay`: approval cards that reach you.
 *
 * - Every card DSH shows is followed from DSH's `approval/request` waterfall.
 *   The plugin only watches: it passes each question on unchanged and never
 *   answers one. A card that waits while you are away is announced on the
 *   Mac and, if you set an ntfy topic, on your phone.
 * - Other plugins can ask for a subagent's step in the lead conversation of
 *   its tree (`ctx.get('approvalsRelay')`, see relay.ts).
 *
 * @module @natgurlain/dsh-approvals-relay
 */

import type { Context } from '@deepseek-ai/cordis'
import { macIdle } from './away.ts'
import type { IdleReader } from './away.ts'
import { Cards } from './cards.ts'
import type { Card } from './cards.ts'
import { macMessage, macNotify, ntfyProblem, pushMessage, pushNtfy } from './notify.ts'
import type { Fetch, Run } from './notify.ts'
import { createRelay } from './relay.ts'
import { Config, settingsOf } from './settings.ts'
import type { ApprovalLike, ApprovalRequest, Outcome, SubagentsLike } from './types.ts'

export { Config }
export type { ApprovalsRelay, RelayRequest } from './relay.ts'
export type { Outcome } from './types.ts'

export const name = 'approvals-relay'

/** How often waiting cards are looked at. */
export const TICK_MS = 15_000

/** Stand-ins for the tests: the clock, the Mac and the network. */
export interface Environment {
  now?: () => number
  idle?: IdleReader
  run?: Run
  fetch?: Fetch
  platform?: NodeJS.Platform
}

export function apply(ctx: Context, config: Config, environment: Environment = {}): void {
  const settings = settingsOf(config)
  const platform = environment.platform ?? process.platform
  const warn = (message: string): void => { ctx.logger?.('approvals-relay').warn(message) }
  const mac = settings.mac && platform === 'darwin'
  const ntfyOff = ntfyProblem(settings.ntfy)
  if (ntfyOff !== undefined && settings.ntfy.topic !== '') warn(`phone pushes are off: ${ntfyOff}`)

  const announce = async (cards: readonly Card[]): Promise<void> => {
    const sent: Promise<void>[] = []
    if (mac) sent.push(macNotify(macMessage(cards), environment.run).catch((error: unknown) => { warn(`macOS notification failed: ${String(error)}`) }))
    if (ntfyOff === undefined) {
      sent.push(pushNtfy(settings.ntfy, pushMessage(cards, settings.ntfy.detail), environment.fetch)
        .catch((error: unknown) => { warn(`ntfy push failed: ${error instanceof Error ? error.message : String(error)}`) }))
    }
    await Promise.all(sent)
  }
  const cards = new Cards(settings, {
    now: environment.now ?? Date.now,
    idle: environment.idle ?? macIdle(platform),
    announce,
  })

  // First in line, so it sees every question before an answerer does; it answers none.
  ctx.on('approval/request' as never, (async (request: ApprovalRequest, next: () => Promise<Outcome>): Promise<Outcome> => {
    const done = cards.watch(request)
    try {
      return await next()
    } finally {
      done()
    }
  }) as never, { prepend: true })

  ctx.effect(() => {
    let running = false
    const timer = setInterval(() => {
      if (running) return
      running = true
      cards.tick().catch((error: unknown) => { warn(`could not announce waiting cards: ${String(error)}`) }).finally(() => { running = false })
    }, TICK_MS)
    timer.unref?.()
    return () => { clearInterval(timer) }
  }, 'approvals-relay: waiting cards')

  ctx.provide('approvalsRelay', createRelay({
    enabled: settings.subagents,
    approval: () => ctx.get('approval' as never) as ApprovalLike | undefined,
    subagents: () => ctx.get('subagents' as never) as SubagentsLike | undefined,
  }))
}
