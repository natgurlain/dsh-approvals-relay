/**
 * A subagent cannot show an approval card: DSH pins every subagent to the
 * `never` approval policy when it starts it, so DSH's own approvals in a
 * subagent are refused before anyone is asked. This module does not change
 * that, and it cannot: those questions never reach a plugin.
 *
 * Plugins with approvals of their own, such as dsh-browser-agent's browser
 * actions, ask the user themselves and have so far had no one to ask for a
 * subagent. For them, `askInLeadConversation` puts the question to the user
 * in the lead conversation of the subagent's tree, through DSH's own approval
 * service:
 *
 * - The card is DSH's ordinary card, answered with Allow (once) or Reject.
 *   The outcome is DSH's: `allowed-once`, `rejected`, `cancelled` or
 *   `unavailable`. Nothing is remembered; the next step asks again.
 * - The lead conversation's policy applies. When it never asks, the answer is
 *   `unavailable`, so the caller falls back to whatever it did before.
 * - DSH asks only while the lead conversation is working (its turn is open).
 *   When it is idle the answer is `unavailable`.
 * - The question is recorded in the lead conversation's log, with the
 *   subagent's name in its reason.
 *
 * @module @natgurlain/dsh-approvals-relay/relay
 */

import type { AgentLike, ApprovalLike, Outcome, SubagentsLike } from './types.ts'
import { OUTCOMES } from './types.ts'

export interface RelayRequest {
  /** The live subagent whose step needs the decision. */
  readonly agent: AgentLike
  /** The tool the step belongs to, shown on the card. */
  readonly toolName: string
  /** Why the step needs approval, shown on the card. */
  readonly reason?: string
  /** Aborting withdraws the card. */
  readonly signal?: AbortSignal
}

export interface ApprovalsRelay {
  /**
   * Ask the user in the lead conversation of `agent`'s subagent tree.
   * Never throws; anything but `allowed-once` is no grant.
   */
  askInLeadConversation(request: RelayRequest): Promise<Outcome>
}

export interface RelayDeps {
  readonly enabled: boolean
  approval(): ApprovalLike | undefined
  subagents(): SubagentsLike | undefined
}

const MAX_REASON = 2000

export function createRelay(deps: RelayDeps): ApprovalsRelay {
  return {
    async askInLeadConversation({ agent, toolName, reason, signal }) {
      if (signal?.aborted) return 'cancelled'
      const approval = deps.approval()
      const subagents = deps.subagents()
      if (!deps.enabled || approval === undefined || subagents === undefined) return 'unavailable'
      let lead: AgentLike
      let name: string
      try {
        lead = subagents.rootOf(agent)
        const self: unknown = subagents.namesOf(agent).self
        name = typeof self === 'string' && self !== '' ? self : agent.id
      } catch {
        // Not a live agent of this DSH.
        return 'unavailable'
      }
      // Not a subagent: it can ask DSH itself.
      if (lead === agent) return 'unavailable'
      const policy = approval.overrideOf?.(lead.session) ?? approval.config?.policy
      if (policy === 'never') return 'unavailable'
      const text = `Subagent "${name}" asks: ${reason ?? `approval for ${toolName}`}`
      try {
        const outcome = await approval.request({
          agent: lead,
          toolName,
          reason: text.length <= MAX_REASON ? text : `${text.slice(0, MAX_REASON - 1)}…`,
          ...signal === undefined ? {} : { signal },
        })
        return OUTCOMES.has(outcome) ? outcome as Outcome : 'unavailable'
      } catch {
        // The lead conversation is idle (DSH asks only inside a turn), or its log could not be written.
        return 'unavailable'
      }
    },
  }
}
