/**
 * The approval cards that are waiting for an answer, and when to announce
 * them. A card is announced once, after it has waited `waitSeconds`, and only
 * while the user counts as away: no keyboard or mouse input on the Mac for
 * `awayMinutes`. Where that cannot be read (not a Mac), a card that has
 * waited `awayMinutes` counts as unseen.
 *
 * @module @natgurlain/dsh-approvals-relay/cards
 */

import type { CardText } from './notify.ts'
import type { Settings } from './settings.ts'
import type { ApprovalRequest } from './types.ts'

export interface Card extends CardText {
  readonly since: number
  announced: boolean
}

export interface CardsDeps {
  now(): number
  /** Milliseconds since the last keyboard or mouse input, or undefined when unknown. */
  idle(): Promise<number | undefined>
  /** Announce these cards; called at most once per tick. */
  announce(cards: readonly Card[]): Promise<void>
}

type Rules = Pick<Settings, 'notify' | 'awayMinutes' | 'waitSeconds' | 'onlyTools' | 'skipTools'>

export class Cards {
  readonly waiting = new Set<Card>()

  constructor(private readonly rules: Rules, private readonly deps: CardsDeps) {}

  /** Follow one card until the returned function is called. */
  watch(request: ApprovalRequest): () => void {
    if (!this.wanted(request.toolName)) return () => {}
    const card: Card = {
      toolName: request.toolName,
      reason: request.reason,
      cwd: request.agent.session.header?.cwd,
      since: this.deps.now(),
      announced: false,
    }
    this.waiting.add(card)
    return () => { this.waiting.delete(card) }
  }

  private wanted(tool: string): boolean {
    if (this.rules.notify === 'never') return false
    if (this.rules.skipTools.includes(tool)) return false
    return this.rules.onlyTools.length === 0 || this.rules.onlyTools.includes(tool)
  }

  /** Announce the cards that are due. Returns what was announced. */
  async tick(): Promise<readonly Card[]> {
    const now = this.deps.now()
    const due = [...this.waiting].filter(card => !card.announced && now - card.since >= this.rules.waitSeconds * 1000)
    if (due.length === 0) return []
    const away = this.rules.awayMinutes * 60_000
    let ready = due
    if (this.rules.notify === 'away') {
      const idle = await this.deps.idle()
      ready = idle === undefined ? due.filter(card => now - card.since >= away) : idle >= away ? due : []
    }
    // Answered while the Mac was asked how long it has been idle.
    ready = ready.filter(card => this.waiting.has(card) && !card.announced)
    if (ready.length === 0) return []
    for (const card of ready) card.announced = true
    await this.deps.announce(ready)
    return ready
  }
}
