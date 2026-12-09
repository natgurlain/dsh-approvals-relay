/**
 * How long the Mac's keyboard and mouse have not been used: macOS keeps the
 * count in `HIDIdleTime` (nanoseconds), which `ioreg` prints without any
 * permission. Elsewhere, and when `ioreg` fails, the answer is "unknown".
 *
 * @module @natgurlain/dsh-approvals-relay/away
 */

import { execFile } from 'node:child_process'

export type IdleReader = () => Promise<number | undefined>

/** Milliseconds since the last input, from `ioreg`'s output. */
export function parseIdle(output: string): number | undefined {
  const match = /"HIDIdleTime"\s*=\s*(\d+)/u.exec(output)
  if (match === null) return undefined
  const ms = Number(BigInt(match[1]!) / 1_000_000n)
  return Number.isSafeInteger(ms) ? ms : undefined
}

export function macIdle(platform: NodeJS.Platform = process.platform): IdleReader {
  if (platform !== 'darwin') return async () => undefined
  return () => new Promise((resolve) => {
    execFile('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4', '-k', 'HIDIdleTime'], { timeout: 5_000, maxBuffer: 4 << 20 }, (error, stdout) => {
      resolve(error === null ? parseIdle(stdout) : undefined)
    })
  })
}
