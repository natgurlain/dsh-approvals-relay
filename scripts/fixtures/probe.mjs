// Loaded into the real DSH by smoke-dsh.mjs. It calls DSH's own session methods
// for the test, like its web page does, and gives the agents one tool,
// `probe_relay`, that asks for its step through the plugin's relay, the way
// dsh-browser-agent would for a browser action in a subagent.
import { once } from 'node:events'
import { createServer } from 'node:http'

export const name = 'approvals-relay-smoke-probe'
export const inject = ['typertGateway', 'connection', 'tools']

export async function apply(ctx, config) {
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.effect(() => () => peer.dispose())
  const waiting = new Set()
  ctx.tools.register({
    name: 'probe_relay',
    description: 'Ask for approval through the approvals relay.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    environment: 'independent',
    output: {
      schema: { type: 'object', properties: { outcome: { type: 'string' } }, required: ['outcome'], additionalProperties: false },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(_args, exec) {
      const relay = ctx.get('approvalsRelay')
      if (relay === undefined) return { outcome: 'no relay' }
      // The test withdraws the card, standing in for a user who never answers.
      const withdraw = new AbortController()
      waiting.add(withdraw)
      const signal = AbortSignal.any([exec.signal, withdraw.signal])
      try {
        return { outcome: await relay.askInLeadConversation({ agent: exec.agent, toolName: 'probe_relay', reason: `Click "Pay" with token=${config.token}`, signal }) }
      } finally {
        waiting.delete(withdraw)
      }
    },
  })
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${config.token}`) return response.writeHead(401).end()
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString())
      if (body.withdraw) {
        for (const controller of waiting) controller.abort()
        return response.end('null')
      }
      const result = await ctx.typertGateway.invoke({ ...body, peer, signal: AbortSignal.timeout(30_000) })
      response.end(JSON.stringify(result ?? null))
    } catch (error) {
      response.writeHead(500).end(String(error))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  console.log(`Smoke probe: http://127.0.0.1:${server.address().port}`)
  ctx.effect(() => () => new Promise(resolve => server.close(resolve)))
}
