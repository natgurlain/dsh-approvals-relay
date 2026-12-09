import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, TICK_MS } from '../src/index.ts'
import type { Config } from '../src/settings.ts'
import type { Outcome } from '../src/types.ts'
import { agent, FakeDsh, settle } from './support.ts'

const MINUTE = 60_000

/** The plugin in the stand-in DSH, with a Mac whose idle time the test sets. */
function mount(config: Config = {}, options: { platform?: NodeJS.Platform } = {}) {
  const dsh = new FakeDsh()
  const lead = agent('shop')
  const child = agent('reviewer', { lead, policy: 'never' })
  dsh.add(lead, child)
  const mac: { idle: number | undefined; notes: string[][] } = { idle: 0, notes: [] }
  const pushes: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = []
  apply(dsh.context(), config, {
    platform: options.platform ?? 'darwin',
    idle: async () => mac.idle,
    run: async (file, args) => { mac.notes.push([file, ...args]) },
    fetch: async (url, init) => {
      pushes.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> })
      return { ok: true, status: 200 }
    },
  })
  return { dsh, lead, child, mac, pushes }
}

const PHONE = { ntfy: { topic: 'approvals-7f3k2q9x', server: 'https://ntfy.example' } }

beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }) })
afterEach(() => { vi.useRealTimers() })

async function wait(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  await settle()
}

describe('watching cards', () => {
  it('passes every question on and every answer back unchanged', async () => {
    const { dsh, lead } = mount()
    for (const outcome of ['allowed-once', 'rejected', 'cancelled'] as Outcome[]) {
      const asked = dsh.approval.request({ agent: lead, toolName: 'bash', reason: 'needs the network' })
      await settle()
      expect(dsh.shown).toHaveLength(1)
      expect(dsh.shown[0]!.request).toMatchObject({ agent: lead, toolName: 'bash', reason: 'needs the network' })
      dsh.shown[0]!.answer(outcome)
      expect(await asked).toBe(outcome)
    }
  })

  it('goes first, before any answerer', () => {
    const { dsh } = mount()
    expect(dsh.listeners).toHaveLength(1)
  })

  it('sees nothing of a subagent\'s own DSH approvals, which DSH refuses before asking anyone', async () => {
    const { dsh, child, mac } = mount({ notify: 'always' })
    expect(await dsh.approval.request({ agent: child, toolName: 'bash', reason: 'escalate' })).toBe('rejected')
    await wait(10 * MINUTE)
    expect(mac.notes).toEqual([])
  })
})

describe('announcing waiting cards', () => {
  it('tells the Mac and the phone once, when a card waits while you are away', async () => {
    const { dsh, lead, mac, pushes } = mount(PHONE)
    mac.idle = 20 * MINUTE
    void dsh.approval.request({ agent: lead, toolName: 'bash', reason: 'Run `npm publish` outside the sandbox' })
    await wait(TICK_MS)
    expect(mac.notes).toEqual([])
    await wait(2 * TICK_MS)
    expect(mac.notes).toEqual([[
      '/usr/bin/osascript', '-e', 'on run argv',
      '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', '-e', 'end run',
      'DSH is waiting for your approval', 'bash in shop: Run `npm publish` outside the sandbox',
    ]])
    expect(pushes).toEqual([{
      url: 'https://ntfy.example/',
      headers: { 'content-type': 'application/json' },
      body: {
        topic: 'approvals-7f3k2q9x', priority: 4, tags: ['hourglass'],
        title: 'DSH is waiting for your approval',
        message: 'bash: Run `npm publish` outside the sandbox\nAnswer it in DSH on your Mac.',
      },
    }])
    await wait(10 * MINUTE)
    expect(mac.notes).toHaveLength(1)
    expect(pushes).toHaveLength(1)
    dsh.shown[0]!.answer('rejected')
  })

  it('waits until you have left the Mac', async () => {
    const { dsh, lead, mac } = mount()
    mac.idle = 1 * MINUTE
    void dsh.approval.request({ agent: lead, toolName: 'bash' })
    await wait(3 * MINUTE)
    expect(mac.notes).toEqual([])
    mac.idle = 5 * MINUTE
    await wait(TICK_MS)
    expect(mac.notes).toHaveLength(1)
    expect(mac.notes[0]!.at(-1)).toBe('bash in shop')
  })

  it('says nothing about a card answered in time', async () => {
    const { dsh, lead, mac } = mount({ notify: 'always' })
    void dsh.approval.request({ agent: lead, toolName: 'bash' })
    await wait(TICK_MS)
    dsh.shown[0]!.answer('allowed-once')
    await wait(10 * MINUTE)
    expect(mac.notes).toEqual([])
  })

  it('says nothing about a card withdrawn in time', async () => {
    const { dsh, lead, mac } = mount({ notify: 'always' })
    const stop = new AbortController()
    const asked = dsh.approval.request({ agent: lead, toolName: 'bash', signal: stop.signal })
    stop.abort()
    expect(await asked).toBe('cancelled')
    await wait(10 * MINUTE)
    expect(mac.notes).toEqual([])
  })

  it('puts several cards in one notification', async () => {
    const { dsh, lead, mac, pushes } = mount({ notify: 'always', ...PHONE })
    void dsh.approval.request({ agent: lead, toolName: 'bash' })
    void dsh.approval.request({ agent: lead, toolName: 'browser_click' })
    await wait(3 * TICK_MS)
    expect(mac.notes.map(note => note.slice(-2))).toEqual([['DSH is waiting for 2 approvals', 'bash, browser_click. Answer in DSH.']])
    expect(pushes.map(push => push.body.message)).toEqual(['bash, browser_click. Answer it in DSH on your Mac.'])
  })

  it('never sends a secret', async () => {
    const { dsh, lead, mac, pushes } = mount({ notify: 'always', ...PHONE })
    const key = 'sk-proj-a1b2c3d4e5f6g7h8i9j0'
    void dsh.approval.request({
      agent: lead,
      toolName: 'bash',
      reason: `curl -H "Authorization: Bearer ${key}" https://deploy:hunter22@example.com/?token=abc123def ${key}`,
    })
    await wait(3 * TICK_MS)
    const sent = JSON.stringify([mac.notes, pushes])
    for (const secret of [key, 'hunter22', 'abc123def']) expect(sent).not.toContain(secret)
    expect(sent).toContain('[hidden]')
  })

  it('can leave the reason out of the push', async () => {
    const { dsh, lead, pushes } = mount({ notify: 'always', ntfy: { ...PHONE.ntfy, detail: 'tool' } })
    void dsh.approval.request({ agent: lead, toolName: 'bash', reason: 'Deploy the shop' })
    await wait(3 * TICK_MS)
    expect(pushes.map(push => push.body.message)).toEqual(['bash. Answer it in DSH on your Mac.'])
  })

  it('sends no push without a topic, and none with a server it does not trust', async () => {
    for (const ntfy of [{}, { topic: 'approvals-7f3k2q9x', server: 'http://ntfy.example' }, { topic: 'no spaces' }]) {
      const { dsh, lead, mac, pushes } = mount({ notify: 'always', ntfy })
      void dsh.approval.request({ agent: lead, toolName: 'bash' })
      await wait(3 * TICK_MS)
      expect(mac.notes).toHaveLength(1)
      expect(pushes).toEqual([])
      if ('topic' in ntfy) expect(dsh.warnings.join('\n')).toMatch(/phone pushes are off/u)
      dsh.stop()
    }
  })

  it('follows the tool lists and can be turned off', async () => {
    const cases: [Config, string, number][] = [
      [{ notify: 'always', skipTools: ['bash'] }, 'bash', 0],
      [{ notify: 'always', onlyTools: ['browser_click'] }, 'bash', 0],
      [{ notify: 'always', onlyTools: ['browser_click'] }, 'browser_click', 1],
      [{ notify: 'never' }, 'bash', 0],
      [{ notify: 'always', mac: false }, 'bash', 0],
    ]
    for (const [config, toolName, count] of cases) {
      const { dsh, lead, mac } = mount(config)
      mac.idle = 60 * MINUTE
      void dsh.approval.request({ agent: lead, toolName })
      await wait(3 * TICK_MS)
      expect(mac.notes, JSON.stringify(config)).toHaveLength(count)
      dsh.stop()
    }
  })

  it('away from a Mac, counts a card that waited the away minutes as unseen', async () => {
    const { dsh, lead, mac, pushes } = mount(PHONE, { platform: 'linux' })
    mac.idle = undefined
    void dsh.approval.request({ agent: lead, toolName: 'bash' })
    await wait(4 * MINUTE)
    expect(pushes).toEqual([])
    await wait(1 * MINUTE + TICK_MS)
    expect(pushes).toHaveLength(1)
    expect(mac.notes).toEqual([])
  })

  it('a failed notification does not disturb the card', async () => {
    const dsh = new FakeDsh()
    const lead = agent('shop')
    dsh.add(lead)
    apply(dsh.context(), { notify: 'always', ...PHONE }, {
      platform: 'darwin',
      idle: async () => 0,
      run: async () => { throw new Error('no osascript') },
      fetch: async () => ({ ok: false, status: 403 }),
    })
    const asked = dsh.approval.request({ agent: lead, toolName: 'bash' })
    await wait(3 * TICK_MS)
    expect(dsh.warnings).toEqual(['macOS notification failed: Error: no osascript', 'ntfy push failed: the ntfy server answered 403'])
    dsh.shown[0]!.answer('allowed-once')
    expect(await asked).toBe('allowed-once')
  })

  it('stops with the plugin', async () => {
    const { dsh, lead, mac } = mount({ notify: 'always' })
    dsh.stop()
    void dsh.approval.request({ agent: lead, toolName: 'bash' })
    await wait(3 * TICK_MS)
    expect(mac.notes).toEqual([])
  })
})
