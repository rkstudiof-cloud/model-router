<p align="center"><img src="docs/banner.png" alt="model-router" width="100%"></p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.8.1-6366F1?style=flat-square" alt="Version">
  <img src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-D97757?style=flat-square" alt="Claude Code plugin">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
</p>

# model-router

A Claude Code mod that shows what long chats cost and compacts them when you say so. It can also suggest a **model**, **effort level** and **delegation** for each message; that part is a trial and is off until you turn it on.

Running it for a team? Read [Running model-router in an organization](docs/ORGANIZATION.md): data, rollout and how to measure it.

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

1. **Offers to compact a long chat.** Every model call re-reads the whole chat. Past `longChatTokens` (300k), and again for each 200k it grows, it says what that costs per message and offers to compact. It runs `/compact` once the reply is done, never after a turn you stopped, and asks for open tasks, decisions, file paths and unanswered questions to be kept. Finer details of earlier work are lost, as with any compaction.
2. **Says what changing the model costs** when you do it by hand and re-reading the chat costs $0.25 or more.
3. **Counts it honestly.** A compaction starts as a cost in `/router stats` and turns into a saving as later calls get cheaper. Nothing is claimed past the size at which Claude Code would have compacted by itself.
4. **Keeps to itself.** No message text is stored or sent anywhere extra. Prompts nobody typed, such as notifications and schedules, are left alone.

In 30 days of one heavy user's work, 64% of the estimated main-chat cost was re-reading long chats. Replaying them with every chat compacted at 300k came out about a third cheaper, at best.

## Commands

- `/router`: what is on
- `/router stats`: this session's and all-time estimated costs and savings
- `/router report`: totals to share, with no message text
- `/router force <haiku|sonnet|opus> [low|medium|high]`: pins a model until `/router auto`
- `/router off`: stops everything; `/router auto` resumes and forgets earlier answers
- With `suggestModels` on: `/router log` (the last 15 decisions) and `/router quality` (how each model fared)

## Settings

| Option | Default | What it does |
|---|---|---|
| `longChatTokens` | `300000` | Size at which it offers to compact; `0` turns the offer off, and the least it can be is `100000` |
| `switchNotice` | `true` | Say what changing the model by hand costs |
| `showBand` | `true` | Show the line above the prompt |
| `offerAlwaysCompact` | `false` | Trial: add an answer that compacts every time, without asking again in that chat |
| `suggestModels` | `false` | Trial: suggest a model for each message |
| `useClassifier` | `false` | Trial: let Haiku size messages the keyword rules are unsure about |
| `judgeReactions` | `false` | Trial: let Haiku judge how each reply landed, and learn from it |
| `keepMessageText` | `false` | Keep the first 60 characters of your messages for `/router log` |
| `maxTier` | `opus` | With suggestions: the highest model it picks on its own |
| `switchContextTokens` | `20000` | With suggestions: size above which a cheaper model must pay for itself |
| `respectManualSwitch` | `true` | With suggestions: pause them when you change the model yourself |
| `escalateAfter` | `2` | With suggestions: failed attempts before moving up a model |

**Upgrading from 0.7.0 or earlier:** suggestions, the Haiku calls and stored message text used to be on. To keep them, turn on `suggestModels`, `useClassifier`, `judgeReactions`, `offerAlwaysCompact` and `keepMessageText`. Stored text is removed the first time 0.8.0 runs with `keepMessageText` off.

## Trial: model suggestions

With `suggestModels` on, for each message you type, the router:

1. **Reads only your words.** Notes the app adds, task notifications, scheduled prompts and messages from other sessions are not routed, asked about or judged: their turn carries on with the model already at work. Text you paste is not mistaken for a list of tasks.
2. **Sizes the task** with cheap keyword rules, and, with `useClassifier`, asks Haiku once (4 s timeout) when they are unsure. Haiku also sees the end of the previous reply, because most messages only approve something: "Yes, start Phase 0" is as hard as Phase 0.
3. **Picks a model and effort.** Haiku/low for mechanical edits, routine commands and code searches; Sonnet/low for questions and Sonnet/medium for normal coding; Opus/high for architecture, security, tricky debugging, multi-file refactors, design, UX and writing, and summarise-or-decide questions. It never lowers a session you set to `xhigh` or `max` when the task is hard.
4. **Asks before switching**, with what the switch costs and saves: `Switch to …`, `Stay on …` or `Always switch in this chat`. A model you turn down is not suggested again in that chat, unless fixes keep failing. Your own picks (`use opus`, `/router force`) are never asked about. `/router auto` resets both answers.
5. **Suggests a cheaper model only when it pays for itself.** Each model has its own cache, so a switch re-reads the whole chat uncached. Past `switchContextTokens` (20k) a cheaper model must save at least a quarter of a typical turn's cost after that re-read. At current prices Haiku does in chats up to about 100k tokens and Sonnet does not. Otherwise the router keeps the model and only sets effort. Upgrades always go through.
6. **Locks the model for the whole turn**, so tool steps never switch models mid-turn.
7. **Learns from your reactions.** With `judgeReactions`, after each turn Haiku reads your next message against the reply it answers and records *accepted*, *correction*, *doubt* or *none*. A kind of task you correct clearly more often than the rest (at least 20 judged replies, beyond a 95% range) gets one more level of effort. `/router quality` shows the rates. Signals stay in the plugin's local store; the call sends the end of the reply and your message to Haiku.
8. **Suggests delegation** with a short note only the model reads:
   - broad codebase search → `model-router:scout` (Haiku, read-only, returns a summary)
   - several independent parts → parallel `model-router:builder` subagents (Sonnet, at most 4)
   - design-heavy work → `model-router:architect` (Opus, read-only) plans first
   - an unrelated side task → suggest a separate session
9. **Escalates on failure.** After you report a failed fix `escalateAfter` times, it moves up one model at high effort. While a fix is in progress it never drops to a cheaper model.
10. **Reuses the last decision for follow-ups** ("yes", "continue", "do it").

Slash commands run on your own session model and effort. A session on a model the router cannot rank, such as Fable, is left alone unless you name a model yourself.

### Overrides

- In a message: `use opus`, `switch to haiku`, `go cheap`, `max effort`, `think hard`, `low effort`
- If you change the session model yourself, the router pauses (see `respectManualSwitch`)

## Limits

- Costs are **estimates**: list prices from `hooks/route.ts`, corrected by what Claude Code itself charges for each call.
- Only calls the router itself moved to another model count as saved by switching. Helper agents that Claude runs on a cheaper model by itself do not. How caching would have differed is not modelled.
- All-time totals start again at 0.8.1: earlier ones counted those helper agents.
- Subagents run on the model they were launched with. In a test on 40 real briefs launched without a model, only 8% of the cost was work a cheaper model should do.
- Prompts typed while a turn is running are not routed, to protect the cache.
