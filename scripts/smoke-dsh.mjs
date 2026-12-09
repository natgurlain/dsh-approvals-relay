// The built plugin in a real DSH. A local stand-in for the model drives a lead
// conversation and a subagent; a local stand-in for ntfy receives the pushes,
// so nothing goes to a public topic. DSH gets its own temporary home, and no
// browser is connected, so every card waits, as it does when you are away.
//
// DSH_SMOKE_CLI names the lib/bin.js of an installed @deepseek-ai/dsh, or a
// `dsh` command such as the app's; without it, the version below is installed
// into the test's temporary folder.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const DSH_VERSION = '0.2.3-alpha.4'
assert.ok(existsSync(join(root, 'lib/index.js')), 'run `pnpm run build` first')

// Not under the system's temporary folder: DSH's sandbox lets every process write there.
await mkdir(join(homedir(), '.cache'), { recursive: true })
const directory = await realpath(await mkdtemp(join(homedir(), '.cache/dsh-approvals-relay-smoke-')))
process.on('exit', () => rmSync(directory, { recursive: true, force: true }))
let cli = process.env.DSH_SMOKE_CLI
if (cli === undefined) {
  const folder = join(directory, 'dsh')
  await mkdir(folder)
  await writeFile(join(folder, 'package.json'), '{"private":true}')
  execFileSync('npm', ['install', '--no-fund', '--no-audit', `@deepseek-ai/dsh@${DSH_VERSION}`], { cwd: folder, stdio: 'inherit' })
  cli = join(folder, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
}
const dshCommand = cli.endsWith('.js') ? [process.execPath, cli] : [cli]
const runDsh = (args, options) => execFileSync(dshCommand[0], [...dshCommand.slice(1), ...args], options)
console.log(`DSH ${cli.endsWith('.js') ? JSON.parse(await readFile(join(dirname(cli), '../package.json'))).version : runDsh(['--version']).toString().trim()}`)
const env = { ...process.env, DSH_HOME: join(directory, 'home'), DSH_TELEMETRY_DISABLED: '1' }
const token = randomUUID()

async function waitFor(check, label, host, seconds = 120) {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    if (host !== undefined && host.child.exitCode !== null) throw new Error(`DSH ended while waiting for ${label}\n${host.log.slice(-5000)}`)
    const value = await check()
    if (value) return value
    await delay(200)
  }
  throw new Error(`timed out waiting for ${label}\n${host?.log.slice(-5000) ?? ''}`)
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

// ntfy: keeps what was published.
const pushes = []
const ntfy = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  pushes.push(JSON.parse(Buffer.concat(chunks).toString()))
  response.writeHead(200).end('{}')
})
const ntfyPort = await listen(ntfy)

// The model: plays each agent's scripted tool calls, one per request, and keeps the results it was sent.
// A subagent is told so in its context; that is how its requests are told apart.
const textOf = message => typeof message?.content === 'string' ? message.content : (message?.content ?? []).map(part => part?.text ?? '').join('\n')
const SUBAGENT = 'You are a delegated subagent'
let script = {}
const play = steps => ({ steps, at: 0, results: [] })
const model = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
  let reply = 'Done.'
  const messages = body.messages ?? []
  if (body.tools?.length > 0) {
    const who = messages.some(message => textOf(message).includes(SUBAGENT)) ? script.child : script.lead
    if (who !== undefined) {
      const asked = messages.findLastIndex(message => message.role === 'assistant')
      if (who.at > 0) who.results.push(messages.slice(asked + 1).map(textOf).join('\n'))
      reply = who.steps[who.at] ?? reply
      who.at += 1
    }
  }
  const base = { id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'scripted' }
  const delta = typeof reply === 'string'
    ? { role: 'assistant', content: reply }
    : { role: 'assistant', tool_calls: [{ index: 0, id: `call_${randomUUID()}`, type: 'function', function: { name: reply.name, arguments: JSON.stringify(reply.args) } }] }
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`)
  response.end('data: [DONE]\n\n')
})
const modelPort = await listen(model)

async function startDsh() {
  const patch = join(directory, 'host.patch.yml')
  await writeFile(patch, [
    '- id: approvals-relay', '  config:', '    notify: always', '    waitSeconds: 0', '    mac: false',
    '    ntfy:', '      topic: smoke-approvals', `      server: http://127.0.0.1:${ntfyPort}`,
    '- id: agent-default-model', '  config:', '    provider: scripted', '    model: scripted',
    '- id: llm-pi-ai', '  config:', '    providers:', '      scripted:', '        api: openai-completions',
    `        baseURL: http://127.0.0.1:${modelPort}/v1`, '        headers:', '          Authorization: Bearer local',
    '        models:', '          - id: scripted', '        retryPolicy:', '          mode: normal', '          maxRetries: 0',
    '- insert:',
    '    - id: approvals-relay-smoke-probe', `      name: ${JSON.stringify(pathToFileURL(join(root, 'scripts/fixtures/probe.mjs')).href)}`,
    '      config:', `        token: ${JSON.stringify(token)}`, '',
  ].join('\n'))
  const child = spawn(dshCommand[0], [...dshCommand.slice(1), 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const host = { child, log: '' }
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { host.log += data })
  const probe = await waitFor(() => host.log.match(/Smoke probe: (http:\S+)/u)?.[1], 'DSH to start', host)
  await waitFor(() => /dsh web: http:/u.test(host.log), 'DSH to be ready', host)
  const call = async (body) => {
    const response = await fetch(probe, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    const text = await response.text()
    assert.ok(response.ok, `${JSON.stringify(body)}: ${text}\n${host.log.slice(-3000)}`)
    return JSON.parse(text)
  }
  const rpc = (namespace, method, args) => call({ namespace, method, args })
  return {
    ...host,
    rpc,
    withdraw: () => call({ withdraw: true }),
    state: sessionId => rpc('session', 'state', { request: { sessionId } }),
    async start(cwd, text) {
      const created = await rpc('session', 'create', { request: { cwd } })
      const sessionId = typeof created === 'string' ? created : created.sessionId
      await rpc('session', 'prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }] } })
      return sessionId
    },
    async stop() {
      const exit = once(child, 'exit')
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 15_000)
      if (child.exitCode === null) await exit
      clearTimeout(timer)
    },
  }
}

const escalate = { name: 'bash', args: { command: 'echo hi', description: 'Publish', sandbox_permissions: 'danger-full-access', justification: `Publish with password=${token}` } }
const pushText = () => pushes.map(push => `${push.title}\n${push.message}`).join('\n---\n')

let dsh
try {
  runDsh(['plugin', '--profile', 'web', 'add', '-w', `@natgurlain/dsh-approvals-relay@link:${root.replace(/\/$/u, '')}`], { env, cwd: directory, stdio: 'pipe' })
  dsh = await startDsh()
  const work = join(directory, 'work')
  await mkdir(work)

  // 1. The lead conversation asks to leave the sandbox. Nobody answers, so the card waits and is announced.
  script = { lead: play([escalate]) }
  const lead = await dsh.start(work, 'Publish.')
  await waitFor(async () => (await dsh.state(lead)).pendingInput?.includes('approval'), 'the card in the lead conversation', dsh)
  await waitFor(() => pushes.length === 1, 'the push for the waiting card', dsh, 40)
  console.log(`--- push for the lead conversation's card\n${pushText()}`)
  assert.equal(pushes[0].topic, 'smoke-approvals')
  assert.equal(pushes[0].title, 'DSH is waiting for your approval')
  assert.match(pushes[0].message, /^bash: .*\nAnswer it in DSH on your Mac\.$/u)
  assert.ok(!pushText().includes(token), 'a secret was pushed')
  await dsh.rpc('session', 'cancel', { request: { sessionId: lead } })
  await waitFor(async () => !(await dsh.state(lead)).running, 'the lead conversation to stop', dsh)
  assert.deepEqual((await dsh.state(lead)).pendingInput, [], 'the card outlived its conversation')

  // 2. A subagent: DSH refuses its own escalation without asking anyone; its probe_relay step is
  //    asked in the lead conversation, which is waiting for it, and announced.
  script = {
    lead: play([{ name: 'subagent', args: { description: 'Help', name: 'helper', prompt: 'Do your steps.' } }, { name: 'wait_agent', args: { timeout_ms: 120_000 } }]),
    child: play([escalate, { name: 'probe_relay', args: {} }]),
  }
  const second = await dsh.start(work, 'Delegate.')
  await waitFor(async () => (await dsh.state(second)).pendingInput?.includes('approval'), 'the subagent\'s card in the lead conversation', dsh)
  await waitFor(() => pushes.length === 2, 'the push for the subagent\'s card', dsh, 40)
  console.log(`--- push for the subagent's card\n${pushes[1].title}\n${pushes[1].message}`)
  assert.match(pushes[1].message, /^probe_relay: Subagent "helper" asks: Click "Pay" with token=\[hidden\]\nAnswer it in DSH on your Mac\.$/u)
  assert.ok(!pushText().includes(token), 'a secret was pushed')
  const [escalated] = script.child.results
  console.log(`--- the subagent's own escalation\n${escalated}`)
  assert.match(escalated, /reject|denied|not approved|approval/iu)
  // Nobody answers: the subagent stops waiting, and the card is withdrawn.
  await dsh.withdraw()
  await waitFor(() => script.child.results.length >= 2, 'the subagent\'s probe_relay result', dsh)
  console.log(`--- probe_relay result\n${script.child.results[1]}`)
  assert.match(script.child.results[1], /"outcome":"cancelled"/u)
  await waitFor(async () => !(await dsh.state(second)).running, 'the lead conversation to finish', dsh)
  assert.deepEqual((await dsh.state(second)).pendingInput, [])
  await delay(16_000)
  assert.equal(pushes.length, 2, 'a card was announced twice, or the subagent\'s own escalation was announced')
  console.log('Smoke passed.')
} catch (error) {
  console.error(dsh?.log.slice(-6000) ?? '', '\n--- the model\'s script and results\n', JSON.stringify(script, null, 1).slice(0, 4000), '\n--- pushes\n', JSON.stringify(pushes))
  throw error
} finally {
  await dsh?.stop()
  for (const server of [model, ntfy]) {
    server.closeAllConnections()
    server.close()
  }
}
