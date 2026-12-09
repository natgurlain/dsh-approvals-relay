/**
 * What a notification says, and the two ways it is sent: a macOS
 * notification through `osascript`, and a push through an ntfy server.
 *
 * Everything taken from a card is redacted and shortened first. A push
 * leaves the Mac, so it says even less: the tool and a short summary, never
 * the project folder, and it cannot be answered.
 *
 * @module @natgurlain/dsh-approvals-relay/notify
 */

import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { clip } from './redact.ts'
import type { Settings } from './settings.ts'
import { ntfyServer, TOPIC } from './settings.ts'

/** A card as the notifications describe it. */
export interface CardText {
  readonly toolName: string
  readonly reason?: string | undefined
  readonly cwd?: string | undefined
}

export interface Message {
  readonly title: string
  readonly body: string
}

const ANSWER_ON_MAC = 'Answer it in DSH on your Mac.'

function titleFor(count: number): string {
  return count === 1 ? 'DSH is waiting for your approval' : `DSH is waiting for ${count} approvals`
}

function toolsOf(cards: readonly CardText[]): string {
  const names = [...new Set(cards.map(card => clip(card.toolName, 40)))]
  return names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`
}

/** The macOS notification: the tool, the project folder and the reason. */
export function macMessage(cards: readonly CardText[]): Message {
  if (cards.length !== 1) return { title: titleFor(cards.length), body: `${toolsOf(cards)}. Answer in DSH.` }
  const [card] = cards as [CardText]
  const where = card.cwd === undefined ? '' : ` in ${clip(basename(card.cwd), 40)}`
  const reason = clip(card.reason, 160)
  return { title: titleFor(1), body: `${clip(card.toolName, 40)}${where}${reason === '' ? '' : `: ${reason}`}` }
}

/** The phone push: the tool and, with `detail: summary`, a short reason. */
export function pushMessage(cards: readonly CardText[], detail: 'summary' | 'tool'): Message {
  if (cards.length !== 1 || detail === 'tool') return { title: titleFor(cards.length), body: `${toolsOf(cards)}. ${ANSWER_ON_MAC}` }
  const [card] = cards as [CardText]
  const reason = clip(card.reason, 100)
  return { title: titleFor(1), body: `${clip(card.toolName, 40)}${reason === '' ? '' : `: ${reason}`}\n${ANSWER_ON_MAC}` }
}

export type Run = (file: string, args: readonly string[]) => Promise<void>

const run: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 10_000 }, error => error === null ? resolve() : reject(error))
})

/** The text travels as arguments, never as AppleScript source. */
export function macNotify(message: Message, runner: Run = run): Promise<void> {
  return runner('/usr/bin/osascript', [
    '-e', 'on run argv',
    '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"',
    '-e', 'end run',
    message.title,
    message.body,
  ])
}

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>

/** Why a push cannot be sent with these settings, or undefined when it can. */
export function ntfyProblem(ntfy: Settings['ntfy']): string | undefined {
  if (ntfy.topic === '') return 'no topic is set'
  if (!TOPIC.test(ntfy.topic)) return 'the topic may only have letters, digits, - and _ (at most 64)'
  if (ntfyServer(ntfy.server) === undefined) return 'the server must be an https address, or http on 127.0.0.1'
  return undefined
}

/** Publish one message as JSON to the server's address, as ntfy documents it. */
export async function pushNtfy(ntfy: Settings['ntfy'], message: Message, fetcher: Fetch = fetch as unknown as Fetch): Promise<void> {
  const problem = ntfyProblem(ntfy)
  if (problem !== undefined) throw new Error(problem)
  const url = ntfyServer(ntfy.server)!
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (ntfy.token !== '') headers.authorization = `Bearer ${ntfy.token}`
  const response = await fetcher(url.href, {
    method: 'POST',
    headers,
    body: JSON.stringify({ topic: ntfy.topic, title: message.title, message: message.body, priority: 4, tags: ['hourglass'] }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`the ntfy server answered ${response.status}`)
}
