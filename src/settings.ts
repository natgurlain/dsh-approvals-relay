/**
 * The plugin's settings, with their defaults.
 *
 * @module @natgurlain/dsh-approvals-relay/settings
 */

import z from '@deepseek-ai/schemastery'

export interface NtfyConfig {
  topic?: string
  server?: string
  token?: string
  detail?: 'summary' | 'tool'
}

export interface Config {
  notify?: 'away' | 'always' | 'never'
  awayMinutes?: number
  waitSeconds?: number
  mac?: boolean
  ntfy?: NtfyConfig
  onlyTools?: string[]
  skipTools?: string[]
  subagents?: boolean
}

export interface Settings {
  notify: 'away' | 'always' | 'never'
  awayMinutes: number
  waitSeconds: number
  mac: boolean
  ntfy: Required<NtfyConfig>
  onlyTools: string[]
  skipTools: string[]
  subagents: boolean
}

export const Config: z<Config> = z.object({
  notify: z.union(['away', 'always', 'never'] as const).default('away')
    .description('When a waiting card is announced: only while you are away from the Mac, always, or never.'),
  awayMinutes: z.number().min(0).max(24 * 60).default(5)
    .description('You count as away after this many minutes without using the keyboard or mouse of the Mac.'),
  waitSeconds: z.natural().max(3600).default(30)
    .description('A card is announced only after it has waited this long, so cards answered at once make no noise.'),
  mac: z.boolean().default(true).description('Show a macOS notification.'),
  ntfy: z.object({
    topic: z.string().default('').description('ntfy topic for phone pushes; empty means no pushes. Pick a long random name.'),
    server: z.string().default('https://ntfy.sh').description('ntfy server.'),
    token: z.string().role('secret').default('').description('Access token for a protected topic (optional).'),
    detail: z.union(['summary', 'tool'] as const).default('summary')
      .description('What a push says: the tool and a short redacted summary, or the tool only.'),
  }).description('Phone pushes through ntfy, off by default.'),
  onlyTools: z.array(z.string()).default([]).description('Announce cards for these tools only; empty means every tool.'),
  skipTools: z.array(z.string()).default([]).description('Never announce cards for these tools.'),
  subagents: z.boolean().default(true)
    .description('Let other plugins ask for a subagent\'s step in the lead conversation of its subagent tree.'),
})

export function settingsOf(config: Config | undefined): Settings {
  return Config(config ?? {}) as Settings
}

/** ntfy topics are 1 to 64 letters, digits, `-` and `_`. */
export const TOPIC = /^[-_A-Za-z0-9]{1,64}$/u

/** An https server, or http on this machine only. Undefined when the address is not one of these. */
export function ntfyServer(server: string): URL | undefined {
  try {
    const url = new URL(server)
    if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return undefined
    if (url.protocol === 'https:') return url
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
    return url.protocol === 'http:' && local ? url : undefined
  } catch {
    return undefined
  }
}
