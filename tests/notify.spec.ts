import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, onTestFinished } from 'vitest'
import { parseIdle } from '../src/away.ts'
import { macMessage, pushMessage, pushNtfy } from '../src/notify.ts'
import { clip, redact } from '../src/redact.ts'
import { settingsOf } from '../src/settings.ts'

/** A local stand-in for an ntfy server; nothing goes to a public topic. */
async function fakeNtfy(status = 200) {
  const received: { url: string; authorization: string | undefined; body: unknown }[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    received.push({ url: request.url ?? '', authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) })
    response.writeHead(status).end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())))
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

describe('ntfy', () => {
  it('publishes JSON to the server, with the token when there is one', async () => {
    const ntfy = await fakeNtfy()
    const settings = settingsOf({ ntfy: { topic: 'approvals-7f3k2q9x', server: `${ntfy.url}/base`, token: 'tk_local' } }).ntfy
    await pushNtfy(settings, { title: 'T', body: 'B' })
    expect(ntfy.received).toEqual([{
      url: '/base/',
      authorization: 'Bearer tk_local',
      body: { topic: 'approvals-7f3k2q9x', title: 'T', message: 'B', priority: 4, tags: ['hourglass'] },
    }])
  })

  it('reports a refusal', async () => {
    const ntfy = await fakeNtfy(429)
    await expect(pushNtfy(settingsOf({ ntfy: { topic: 'approvals', server: ntfy.url } }).ntfy, { title: 'T', body: 'B' })).rejects.toThrow('429')
  })

  it.each([
    ['', 'no topic'],
    ['a/b', 'letters, digits'],
  ])('sends nothing for the topic %j', async (topic, problem) => {
    await expect(pushNtfy(settingsOf({ ntfy: { topic } }).ntfy, { title: 'T', body: 'B' })).rejects.toThrow(problem)
  })

  it.each(['http://ntfy.example', 'ftp://127.0.0.1', 'https://user:pass@ntfy.example', 'https://ntfy.example/?topic=x', 'not a url'])('trusts no server like %s', async (server) => {
    await expect(pushNtfy(settingsOf({ ntfy: { topic: 'approvals', server } }).ntfy, { title: 'T', body: 'B' })).rejects.toThrow('https')
  })
})

describe('messages', () => {
  const card = { toolName: 'bash', reason: 'Run\n  the deploy   script', cwd: '/Users/someone/work/shop' }

  it('on the Mac: the tool, the project folder and the reason', () => {
    expect(macMessage([card])).toEqual({ title: 'DSH is waiting for your approval', body: 'bash in shop: Run the deploy script' })
  })

  it('on the phone: never the project folder', () => {
    expect(pushMessage([card], 'summary').body).toBe('bash: Run the deploy script\nAnswer it in DSH on your Mac.')
    expect(pushMessage([card], 'tool').body).toBe('bash. Answer it in DSH on your Mac.')
  })

  it('names at most four tools', () => {
    const cards = ['a', 'b', 'c', 'd', 'e', 'f', 'a'].map(toolName => ({ toolName }))
    expect(macMessage(cards)).toEqual({ title: 'DSH is waiting for 7 approvals', body: 'a, b, c, d and 2 more. Answer in DSH.' })
  })

  it('shortens', () => {
    expect(pushMessage([{ toolName: 't'.repeat(100), reason: 'r'.repeat(500) }], 'summary').body.split('\n')[0]).toHaveLength(40 + 2 + 100)
    expect(clip('a b', 2)).toBe('a…')
  })
})

describe('redaction', () => {
  it.each([
    ['Authorization: Bearer abc.def.ghi', 'Authorization: Bearer [hidden]'],
    ['https://me:pw@host/x', 'https://[hidden]@host/x'],
    ['password=letmein now', 'password=[hidden] now'],
    ['token: "q1w2e3r4"', 'token: "[hidden]"'],
    ['key ghp_abcdefghijklmnop1234', 'key [hidden]'],
    ['mail someone@example.org', 'mail [hidden]'],
    ['id 0123456789abcdef0123456789abcdef', 'id [hidden]'],
  ])('%s', (text, expected) => {
    expect(redact(text)).toBe(expected)
  })
})

describe('the Mac\'s idle time', () => {
  it('reads ioreg\'s nanoseconds', () => {
    expect(parseIdle('    | |     "HIDIdleTime" = 213868708123\n')).toBe(213_868)
    expect(parseIdle('nothing')).toBeUndefined()
  })
})
