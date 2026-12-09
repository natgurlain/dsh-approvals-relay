/**
 * Notifications leave DSH, and a push leaves the Mac. Anything in a card's
 * text that looks like a key, a token or a password is replaced first.
 * The same rules as dsh-health-check's page.
 *
 * @module @natgurlain/dsh-approvals-relay/redact
 */

import { homedir } from 'node:os'

const HIDDEN = '[hidden]'

export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(/\u001b\[[0-9;]*m/gu, '')
  for (const secret of secrets) if (secret.length >= 4) out = out.replaceAll(secret, HIDDEN)
  out = out
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu, `$1${HIDDEN}@`)
    .replace(/\b(Bearer|Basic)\s+[^\s"',;]+/giu, `$1 ${HIDDEN}`)
    .replace(/((?:api[-_ ]?key|token|secret|password|passwd|authorization)["']?\s*[:=]\s*["']?)(?!Bearer|Basic)[^\s"',;&]+/giu, `$1${HIDDEN}`)
    .replace(/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abp]|hf|AIza)[-_][A-Za-z0-9_-]{8,}/gu, HIDDEN)
    .replace(/\b[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/gu, HIDDEN)
    .replace(/\b(?=[A-Za-z0-9_]*\d)(?=[A-Za-z0-9_]*[A-Za-z])[A-Za-z0-9_]{32,}\b/gu, HIDDEN)
  const home = homedir()
  return home.length > 1 ? out.replaceAll(home, '~') : out
}

/** One line of at most `max` characters, redacted. */
export function clip(text: string | undefined, max: number, secrets: readonly string[] = []): string {
  const line = redact(text ?? '', secrets).replace(/\s+/gu, ' ').trim()
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}
