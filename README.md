<p align="center"><img src="docs/banner.png" alt="model-router" width="100%"></p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.7.0-6366F1?style=flat-square" alt="Version">
  <img src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-D97757?style=flat-square" alt="Claude Code plugin">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
</p>

# model-router

A Claude Code mod that picks the **model**, **effort level** and **delegation strategy** for each message you send, to keep credit use down without losing quality.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install model-router --marketplace rkstudiof-cloud/model-router
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell (the `claude plugin install` command has no `--marketplace` option, so add the marketplace first):

```bash
claude plugin marketplace add rkstudiof-cloud/model-router
```

```bash
claude plugin install model-router@model-router
```

Then restart Claude Code. Settings can be passed at install with `--config KEY=VALUE`.

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `rkstudiof-cloud/model-router`, then Add plugin.

## What it does

For each message you type, the router:

1. **Reads only your words.** Notes the app adds, task notifications, scheduled prompts and messages from other sessions are not routed, asked about or judged: their turn carries on with the model already at work. Text you paste is not mistaken for a list of tasks.
2. **Sizes the task** with cheap keyword rules, and asks Haiku once (4 s timeout) when they are unsure. Haiku also sees the end of the previous reply, because most messages only approve something: "Yes, start Phase 0" is as hard as Phase 0.
3. **Picks a model and effort.** Haiku/low for mechanical edits, routine commands and code searches; Sonnet/low for questions and Sonnet/medium for normal coding; Opus/high for architecture, security, tricky debugging, multi-file refactors, design, UX and writing, and summarise-or-decide questions. It never lowers a session you set to `xhigh` or `max` when the task is hard.
4. **Asks before switching**, with what the switch costs and saves: `Switch to …`, `Stay on …` or `Always switch in this chat`. A model you turn down is not suggested again in that chat, unless fixes keep failing. Your own picks (`use opus`, `/router force`) are never asked about. `/router auto` resets both answers.
5. **Suggests a cheaper model only when it pays for itself.** Each model has its own cache, so a switch re-reads the whole chat uncached. Past `switchContextTokens` (20k) a cheaper model must save at least a quarter of a typical turn's cost after that re-read. At current prices Haiku does in chats up to about 100k tokens and Sonnet does not. Otherwise the router keeps the model and only sets effort. Upgrades always go through.
6. **Offers to compact a long chat.** Past `longChatTokens` (300k), and again for each 200k it grows, it says what re-reading the chat costs per message and offers `Compact after this reply`, `Always at 300k in this chat` or `Keep it whole`. The compaction runs `/compact` once the reply is done, never after a turn you stopped, and is told to keep open tasks, decisions, file paths and unanswered questions. Finer details of earlier work are lost, as with any compaction. In 30 days of real use, 64% of the estimated cost was re-reading long chats; replaying them with a compaction at 300k came out about a third cheaper. `/router auto` resets the answer.
7. **Locks the model for the whole turn**, so tool steps never switch models mid-turn.
8. **Learns from your reactions.** After each turn Haiku reads your next message against the reply it answers and records *accepted*, *correction*, *doubt* or *none*. A kind of task you correct clearly more often than the rest (at least 20 judged replies, beyond a 95% range) gets one more level of effort. `/router quality` shows the rates. Turn the judging off with `judgeReactions`. Signals stay in the plugin's local store; the call sends the end of the reply and your message to Haiku.
9. **Suggests delegation** with a short note only the model reads:
   - broad codebase search → `model-router:scout` (Haiku, read-only, returns a summary)
   - several independent parts → parallel `model-router:builder` subagents (Sonnet, at most 4)
   - design-heavy work → `model-router:architect` (Opus, read-only) plans first
   - an unrelated side task → suggest a separate session
10. **Escalates on failure.** After you report a failed fix `escalateAfter` times, it moves up one model at high effort. While a fix is in progress it never drops to a cheaper model.
11. **Reuses the last decision for follow-ups** ("yes", "continue", "do it").

Slash commands run on your own session model and effort. A session on a model the router cannot rank, such as Fable, is left alone unless you name a model yourself.

## Overrides

- In a message: `use opus`, `switch to haiku`, `go cheap`, `max effort`, `think hard`, `low effort`
- `/router force <haiku|sonnet|opus> [low|medium|high]` pins a model until `/router auto`
- `/router off` stops routing; `/router auto` resumes it
- If you change the session model yourself, the router pauses (see `respectManualSwitch`)

## Seeing what it does

- A one-line band above the prompt shows the decision and estimated savings, with a Pause/Resume button
- A status line entry shows the same in short form
- `/router stats` shows this session's and all-time estimated cost against your session model
- `/router quality`: how each model fared, from your own words and choices
- `/router log` shows the last 15 decisions with the reason for each

## Settings

| Option | Default | What it does |
|---|---|---|
| `maxTier` | `opus` | The highest model the router picks on its own |
| `switchContextTokens` | `20000` | Context size above which a cheaper model must pay for itself |
| `longChatTokens` | `300000` | Context size at which it offers to compact; `0` turns the offer off |
| `useClassifier` | `true` | Haiku fallback when the heuristics are unsure |
| `judgeReactions` | `true` | Haiku judges how each reply landed (one small call per turn) |
| `respectManualSwitch` | `true` | Pause when you change the model yourself |
| `showBand` | `true` | Show the band above the prompt |
| `escalateAfter` | `2` | Failed attempts before moving up a model |

## Limits

- Costs are **estimates** from the list prices in `hooks/route.ts`, by model version, checked on 2026-12-22. `/router stats` also shows the engine's real session total.
- All-time totals start again at 0.6.0: earlier ones used old prices and lost updates when several sessions were open.
- The baseline prices the same tokens at your session model's rate, subagents included. It does not model how caching would have differed.
- Subagents run on the model they were launched with. The router does not reroute them: in a test on 40 real briefs launched without a model, only 8% of the cost was work a cheaper model should do.
- Prompts typed while a turn is already running are not rerouted, to protect the cache.
