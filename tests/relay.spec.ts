import { describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'
import type { ApprovalsRelay } from '../src/relay.ts'
import type { Config } from '../src/settings.ts'
import { agent, FakeDsh, settle } from './support.ts'

function mount(config: Config = {}, services: { approval?: boolean; subagents?: boolean } = {}) {
  const dsh = new FakeDsh()
  const lead = agent('shop')
  const child = agent('reviewer', { lead, policy: 'never' })
  dsh.add(lead, child)
  apply(dsh.context(services), config, { platform: 'linux', idle: async () => undefined })
  const relay = dsh.provided.get('approvalsRelay') as ApprovalsRelay
  return { dsh, lead, child, relay }
}

describe('a subagent\'s step asked in the lead conversation', () => {
  it('shows DSH\'s own card in the lead conversation, with the subagent\'s name', async () => {
    const { dsh, lead, child, relay } = mount()
    for (const outcome of ['allowed-once', 'rejected'] as const) {
      const asked = relay.askInLeadConversation({ agent: child, toolName: 'browser_type', reason: 'Type into a page that read web content' })
      await settle()
      expect(dsh.shown.map(card => card.request)).toEqual([{
        agent: lead,
        toolName: 'browser_type',
        reason: 'Subagent "reviewer" asks: Type into a page that read web content',
      }])
      dsh.shown[0]!.answer(outcome)
      expect(await asked).toBe(outcome)
    }
  })

  it('withdraws the card when the subagent stops waiting', async () => {
    const { dsh, child, relay } = mount()
    const stop = new AbortController()
    const asked = relay.askInLeadConversation({ agent: child, toolName: 'browser_type', signal: stop.signal })
    await settle()
    expect(dsh.shown).toHaveLength(1)
    stop.abort()
    expect(await asked).toBe('cancelled')
    expect(dsh.shown).toEqual([])
    expect(await relay.askInLeadConversation({ agent: child, toolName: 'browser_type', signal: stop.signal })).toBe('cancelled')
  })

  it.each([
    ['the lead conversation is idle', (lead: ReturnType<typeof agent>) => { lead.turnOpen = false }],
    ['the lead conversation never asks', (lead: ReturnType<typeof agent>) => { lead.policy = 'never' }],
  ])('is unavailable, with no card, when %s', async (_name, change) => {
    const { dsh, lead, child, relay } = mount()
    change(lead)
    expect(await relay.askInLeadConversation({ agent: child, toolName: 'browser_type' })).toBe('unavailable')
    expect(dsh.shown).toEqual([])
  })

  it('is unavailable for an agent that is not a subagent, or not live', async () => {
    const { dsh, lead, relay } = mount()
    expect(await relay.askInLeadConversation({ agent: lead, toolName: 'browser_type' })).toBe('unavailable')
    expect(await relay.askInLeadConversation({ agent: agent('stranger', { lead }), toolName: 'browser_type' })).toBe('unavailable')
    expect(dsh.shown).toEqual([])
  })

  it('is unavailable when turned off, or without DSH\'s approval or subagent service', async () => {
    for (const [config, services] of [[{ subagents: false }, {}], [{}, { approval: false }], [{}, { subagents: false }]] as const) {
      const { dsh, child, relay } = mount(config, services)
      expect(await relay.askInLeadConversation({ agent: child, toolName: 'browser_type' })).toBe('unavailable')
      expect(dsh.shown).toEqual([])
    }
  })

  it('is unavailable when no one can answer, and when an answer is not one of DSH\'s', async () => {
    const { dsh, child, relay } = mount()
    dsh.ui = false
    expect(await relay.askInLeadConversation({ agent: child, toolName: 'browser_type' })).toBe('unavailable')
    dsh.listeners.unshift(async () => 'allowed-always' as never)
    expect(await relay.askInLeadConversation({ agent: child, toolName: 'browser_type' })).toBe('unavailable')
  })

  it('shortens a long reason', async () => {
    const { dsh, child, relay } = mount()
    void relay.askInLeadConversation({ agent: child, toolName: 'browser_type', reason: 'x'.repeat(5000) })
    await settle()
    expect(dsh.shown[0]!.request.reason).toHaveLength(2000)
  })
})
