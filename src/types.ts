/**
 * The parts of DSH this plugin uses, typed by their shape so that the plugin
 * does not load DSH's packages. The names follow DSH 0.2.3-alpha.4:
 * `@deepseek-ai/dsh-user-approval` (`ctx.approval`, the `approval/request`
 * event) and `@deepseek-ai/dsh-subagent` (`ctx.subagents`).
 *
 * @module @natgurlain/dsh-approvals-relay/types
 */

/** DSH's closed approval outcomes. Only `allowed-once` is a grant. */
export type Outcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

export const OUTCOMES: ReadonlySet<unknown> = new Set<Outcome>(['allowed-once', 'rejected', 'cancelled', 'unavailable'])

export interface AgentLike {
  readonly id: string
  readonly session: {
    readonly header?: { readonly cwd?: string }
  }
}

/** One question on DSH's `approval/request` waterfall. */
export interface ApprovalRequest {
  readonly agent: AgentLike
  readonly toolName: string
  readonly callId?: string
  readonly reason?: string
  readonly signal?: AbortSignal
}

/** The slice of `ctx.approval` the relay uses. */
export interface ApprovalLike {
  request(request: ApprovalRequest): Promise<unknown>
  /** The session's own policy, if it set one. */
  overrideOf?(session: unknown): unknown
  readonly config?: { readonly policy?: unknown }
}

/** The slice of `ctx.subagents` the relay uses. */
export interface SubagentsLike {
  /** The lead agent of the caller's subagent tree; the caller itself when it is not a subagent. Throws for an agent that is not live. */
  rootOf(agent: AgentLike): AgentLike
  /** The subagent's name in its tree, such as `reviewer/checker`. */
  namesOf(agent: AgentLike): { readonly self: string }
}
