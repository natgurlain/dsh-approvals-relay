<div align="center">

<img src="icon.svg" width="96" alt="">

# dsh-approvals-relay

**Approval cards that reach you.**<br>
A Mac notification, and if you like a phone push, for every card that waits while you are away. A subagent's step asked in the conversation you are reading.

[![npm](https://img.shields.io/npm/v/%40natgurlain%2Fdsh-approvals-relay?label=npm)](https://www.npmjs.com/package/@natgurlain/dsh-approvals-relay)
[![CI](https://github.com/natgurlain/dsh-approvals-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/natgurlain/dsh-approvals-relay/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.2.3--alpha.4-success)

[Quick start](#quick-start) · [Notifications](#notifications) · [Subagents](#subagents) · [Answering from the phone](#answering-from-the-phone) · [Safety](#safety) · [Configuration](#configuration) · [Limits](#limits)

</div>

---

```text
DSH is waiting for your approval
bash in shop: Publish the package to npm, which needs the network
```

<sub>The Mac notification for a card that has waited while nobody used the Mac. The phone push says <code>bash: Publish the package…</code> and <i>Answer it in DSH on your Mac.</i></sub>

## Why

A long conversation that runs while you sleep stops at the first approval card and waits until morning. Worse, a subagent cannot show a card at all, so its step is refused and the work goes on without it.

- **You hear about a waiting card.** Once, when it has waited and you are not at the Mac.
- **Only the card, nothing else.** The tool and a short reason, with keys, tokens and passwords removed.
- **Answers stay where they were.** You answer in DSH, with DSH's own Allow or Reject. The plugin answers nothing.
- **A subagent's step can be asked in the lead conversation,** for plugins that ask for their own steps, such as dsh-browser-agent.

## Quick start

In the DeepSeek Harness app, open **Plugins → Add plugin**, enter `@natgurlain/dsh-approvals-relay` and install. For `dsh web`:

```sh
dsh plugin --profile web add @natgurlain/dsh-approvals-relay
```

Restart DSH. Mac notifications work at once. For phone pushes, install the [ntfy](https://ntfy.sh) app, subscribe to a topic with a long random name, and set it as `ntfy.topic`.

<details>
<summary><b>Install from a checkout</b></summary>

You need Node.js 24.9+ and pnpm.

```sh
git clone https://github.com/natgurlain/dsh-approvals-relay.git && cd dsh-approvals-relay
pnpm install && pnpm run build
dsh plugin --profile web add -w "@natgurlain/dsh-approvals-relay@link:$PWD"
```

</details>

## Notifications

Every approval card DSH shows passes the plugin first. It notes the card and passes it on unchanged; when the card is answered or withdrawn, the plugin forgets it.

A card is announced when:

1. it has waited `waitSeconds` (30), so cards answered at once make no noise, and
2. you are away: nobody has used the Mac's keyboard or mouse for `awayMinutes` (5). macOS reports that time to any program without a permission. On another system, a card that has waited `awayMinutes` counts as unseen.

Each card is announced once. Cards that are due together share one notification, such as *DSH is waiting for 3 approvals: bash, browser_click*.

- **On the Mac** a notification with the tool, the project folder and the reason, up to 160 characters.
- **On the phone**, only with an ntfy topic set: the tool and the reason up to 100 characters (`ntfy.detail: tool` leaves the reason out), never the folder, and *Answer it in DSH on your Mac.*

Everything taken from a card first goes through the same redaction as dsh-health-check: `Bearer …`, `token=…`, `password: …`, `user:password@` in addresses, keys that look like `sk-…`, `ghp_…` or `AIza…`, e-mail addresses and long random strings become `[hidden]`, and your home folder becomes `~`.

## Subagents

DSH starts every subagent with approvals turned off: its permissions are fixed when it starts, and any step of its own that needs approval, such as a shell command outside the sandbox, is refused before anyone is asked. This is a promise DSH makes, and the plugin keeps it. Those questions never reach a plugin, so there is nothing to announce or relay.

Plugins that ask for their own steps are different. dsh-browser-agent, for example, asks before a browser action and, in a subagent, falls back to its side panel in the browser; when the panel is closed, the step is refused (*No browser side panel was available …*). For them the plugin offers to ask in the lead conversation of the subagent's tree:

```ts
const relay = ctx.get('approvalsRelay')
const outcome = await relay?.askInLeadConversation({ agent, toolName: 'browser_type', reason: 'Type into a form on example.com', signal })
// 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'; anything but 'allowed-once' is no grant
```

- The card is DSH's own, from DSH's own approval service, with *Subagent "reviewer" asks:* before the reason. It is recorded in the lead conversation's log.
- The answer is Allow (once) or Reject. Nothing is remembered: the next step asks again.
- The lead conversation's setting applies. When it never asks, the answer is `unavailable` and the caller does what it did before.
- DSH asks only while the lead conversation is working, for example while it waits for its subagents with `wait_agent`. When it is idle the answer is `unavailable`.
- Aborting `signal` withdraws the card.

The relay can be turned off with `subagents: false`. dsh-browser-agent does not call it yet.

## Answering from the phone

The phone push is information only. You answer on the Mac.

To answer from a phone, the answer has to travel from the phone to DSH, which listens on 127.0.0.1 only. A link in the push to a local address does nothing on a phone. The ways that do reach the Mac all open an approval channel from outside:

- A reply through ntfy (an action button that publishes to a second topic the plugin listens to) means that anyone who can publish to that topic can approve a step. On ntfy.sh a topic is protected only by its name unless you have an account, and the push and its buttons pass through ntfy's servers.
- A signed one-time link needs a server that the phone can reach, which means exposing DSH or a helper to the network, and the signing key would decide what an agent may do on your Mac.

Both would turn a notification service into something that can let an agent act, which is a larger change than the problem needs. Rejecting from the phone would be harmless, but a button that can only say no is confusing, so there is none.

## Safety

- **Nothing is approved by the plugin.** It watches DSH's `approval/request` question and passes it on unchanged; the answer comes from DSH's own card. The relay asks through DSH's approval service and returns its answer, so DSH's rules decide (open turn, the conversation's setting, Allow once or Reject).
- **No subagent gains anything.** DSH's own refusals in subagents are untouched.
- **Notifications carry little.** See [Notifications](#notifications). The Mac notification is shown through `osascript` with the text passed as arguments, never as script.
- **Pushes go only where you say.** No push is sent without `ntfy.topic`. The server must be `https`, or `http` on 127.0.0.1. Anyone who knows your topic can read the pushes; choose a long random name, or protect the topic and set `ntfy.token`.

## Configuration

Set these in `cordis.patch.yml` or in the profile's plugin settings.

| Key | Default | |
|---|---|---|
| `notify` | `away` | when a waiting card is announced: `away`, `always` or `never` |
| `awayMinutes` | `5` | you count as away after this many minutes without keyboard or mouse input on the Mac |
| `waitSeconds` | `30` | a card is announced only after it has waited this long |
| `mac` | `true` | show a macOS notification |
| `ntfy.topic` | empty | ntfy topic for phone pushes; empty means none |
| `ntfy.server` | `https://ntfy.sh` | ntfy server |
| `ntfy.token` | empty | access token for a protected topic |
| `ntfy.detail` | `summary` | `summary`: the tool and a short reason; `tool`: the tool only |
| `onlyTools` | `[]` | announce cards for these tools only; empty means every tool |
| `skipTools` | `[]` | never announce cards for these tools |
| `subagents` | `true` | let other plugins ask for a subagent's step in the lead conversation |

## Limits

- Questions from DSH's other card, *ask the user* (`ask_user`), are not announced.
- Waiting cards are looked at every 15 seconds, so a notification comes up to 15 seconds after it is due.
- A card shown in the browser only, such as dsh-browser-agent's cards for sites set to *Always ask*, is not DSH's card and is not announced.
- When DSH runs on another machine, its idle time is that machine's. Without macOS there is no Mac notification; pushes still work.
- Clicking the Mac notification opens Script Editor, not DSH: notifications sent by `osascript` belong to it.

## Development

```sh
pnpm install
pnpm run typecheck
pnpm test            # vitest, with a stand-in for DSH's approval service and a local stand-in for ntfy
pnpm run build
pnpm run smoke       # the built plugin in a real DSH with a temporary home, a stand-in model and a local ntfy
```

`DSH_SMOKE_CLI=$(which dsh) pnpm run smoke` uses the DSH that came with the app instead of installing one.

Releases: bump `package.json`, push a `vX.Y.Z` tag, and the release workflow tests, attests and publishes to npm through trusted publishing.

## More DSH plugins

Part of a suite of 13 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugins by [@natgurlain](https://github.com/natgurlain):

- [dsh-browser-agent](https://github.com/natgurlain/dsh-browser-agent) — an AI agent for your real browser that asks before it acts
- [dsh-token-usage](https://github.com/natgurlain/dsh-token-usage) — where your tokens go, by day, model, project and session
- [dsh-prompt-improver](https://github.com/natgurlain/dsh-prompt-improver) — an Improve button that rewrites your draft using your project's real files
- [dsh-dreaming](https://github.com/natgurlain/dsh-dreaming) — reviews past sessions between conversations, consolidates them into versioned memory
- [dsh-code-checker](https://github.com/natgurlain/dsh-code-checker) — after each edit, the agent sees the type errors and missing imports it introduced
- [dsh-health-check](https://github.com/natgurlain/dsh-health-check) — one page showing what works and what doesn't
- [dsh-backup-model](https://github.com/natgurlain/dsh-backup-model) — a backup model that answers when your own can't be reached
- [dsh-dev-ports](https://github.com/natgurlain/dsh-dev-ports) — agents take ports from your machine's registry and hand you friendly URLs
- [dsh-queue-keeper](https://github.com/natgurlain/dsh-queue-keeper) — queued messages survive restarts
- [dsh-free-web-search](https://github.com/natgurlain/dsh-free-web-search) — free web search: Tavily, Brave, SearXNG, X via Grok, Wikipedia/Hacker News
- [dsh-self-context](https://github.com/natgurlain/dsh-self-context) — a working graph plus reversible fold/unfold of the agent's history
- [dsh-remote](https://github.com/natgurlain/dsh-remote) — work on SSH hosts from the desktop app

## License

[MIT](LICENSE) © 2026 Nat Gurlain
