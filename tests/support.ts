import type { Context } from '@deepseek-ai/cordis'
import type { AgentLike, ApprovalRequest, Outcome } from '../src/types.ts'

type Listener = (request: ApprovalRequest, next: () => Promise<Outcome>) => Promise<Outcome>

/** An agent of the stand-in DSH. `lead` is the root of its subagent tree. */
export interface FakeAgent extends AgentLike {
  lead?: FakeAgent
  name: string
  turnOpen: boolean
  policy: 'ask' | 'never'
}

export function agent(name: string, options: Partial<FakeAgent> = {}): FakeAgent {
  return { id: `session-${name}`, name, session: { header: { cwd: `/work/${name}` } }, turnOpen: true, policy: 'ask', ...options }
}

/** A card the stand-in user interface shows until it is answered. */
export interface ShownCard {
  request: ApprovalRequest
  answer(outcome: Outcome): void
}

/**
 * The approval service as DSH 0.2.3-alpha.4 has it: a question needs an open
 * turn, the `never` policy rejects before any listener, and the listeners form
 * a waterfall whose last step is the user interface (`shown`). Listeners added
 * with `prepend` go first.
 */
export class FakeDsh {
  readonly listeners: Listener[] = []
  readonly shown: ShownCard[] = []
  readonly provided = new Map<string, unknown>()
  readonly agents = new Set<FakeAgent>()
  readonly effects: (() => void)[] = []
  readonly warnings: string[] = []
  /** Whether a user interface is there to show cards. */
  ui = true

  readonly approval = {
    config: { policy: 'ask' as const },
    overrideOf: (session: unknown) => [...this.agents].find(member => member.session === session)?.policy,
    request: async (request: ApprovalRequest): Promise<Outcome> => {
      const asker = request.agent as FakeAgent
      if (!asker.turnOpen) throw new Error('approval.request() outside an open turn')
      if (request.signal?.aborted) return 'cancelled'
      if (asker.policy === 'never') return 'rejected'
      const answer = this.dispatch(request, 0).catch(() => 'unavailable' as const)
      if (request.signal === undefined) return answer
      const signal = request.signal
      return new Promise<Outcome>((resolve) => {
        signal.addEventListener('abort', () => { resolve('cancelled') }, { once: true })
        void answer.then(resolve)
      })
    },
  }

  readonly subagents = {
    rootOf: (member: AgentLike): AgentLike => {
      const live = member as FakeAgent
      if (!this.agents.has(live)) throw new Error('subagent tree access requires the exact live caller')
      return live.lead ?? live
    },
    namesOf: (member: AgentLike) => ({ self: (member as FakeAgent).lead === undefined ? 'lead' : (member as FakeAgent).name }),
  }

  private dispatch(request: ApprovalRequest, index: number): Promise<Outcome> {
    const listener = this.listeners[index]
    if (listener !== undefined) return listener(request, () => this.dispatch(request, index + 1))
    if (!this.ui) return Promise.resolve('unavailable')
    return new Promise((resolve) => {
      const card: ShownCard = {
        request,
        answer: (outcome) => {
          this.shown.splice(this.shown.indexOf(card), 1)
          resolve(outcome)
        },
      }
      this.shown.push(card)
      request.signal?.addEventListener('abort', () => { card.answer('cancelled') }, { once: true })
    })
  }

  add(...members: FakeAgent[]): this {
    for (const member of members) this.agents.add(member)
    return this
  }

  /** The `ctx` a plugin gets. */
  context(services: { approval?: boolean; subagents?: boolean } = {}): Context {
    const get = (name: string): unknown => {
      if (name === 'approval') return services.approval === false ? undefined : this.approval
      if (name === 'subagents') return services.subagents === false ? undefined : this.subagents
      return this.provided.get(name)
    }
    return {
      get,
      on: (name: string, listener: Listener, options?: { prepend?: boolean }) => {
        if (name !== 'approval/request') throw new Error(`unexpected event ${name}`)
        if (options?.prepend === true) this.listeners.unshift(listener)
        else this.listeners.push(listener)
      },
      effect: (setup: () => () => void) => { this.effects.push(setup()) },
      provide: (name: string, value: unknown) => { this.provided.set(name, value) },
      logger: () => ({ warn: (message: string) => { this.warnings.push(message) } }),
    } as unknown as Context
  }

  stop(): void {
    for (const dispose of this.effects.splice(0)) dispose()
  }
}

/** Let pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve))
}
