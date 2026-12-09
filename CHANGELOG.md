# Changelog

## v0.1.0

First release.

- **A notification for every approval card that waits while you are away.** A macOS notification
  always, and a phone push through ntfy when you set a topic. A card is announced once, after it
  has waited 30 seconds and nobody has used the Mac for 5 minutes. Keys, tokens and passwords in
  the card's text are removed first; the push carries only the tool and a short reason.
- **A subagent's step asked in the lead conversation**, for plugins that ask for their own steps:
  `ctx.get('approvalsRelay').askInLeadConversation(...)` shows DSH's own card there, answered with
  Allow (once) or Reject. DSH's own refusals in subagents stay as they are.
- The plugin answers no card itself, and a push cannot be answered from the phone.
