# Running model-router in an organization

What it does when nobody changes a setting, what it stores and sends, how to roll it out, and how to find out whether it is worth keeping.

## What people see

**Long chats.** Every model call re-reads the whole chat. When a chat passes 300,000 tokens, the router says what that costs and asks once:

> This chat holds 400k tokens, and re-reading them costs about $0.88 on every message (an estimate). Compacting it to a summary costs about $0.70 once, then about $0.13 a message. Finer details of earlier work are lost. Compact it?

*New task: use a fresh chat* asks Claude to hand the task to a new chat with a brief. *Compact after this reply* runs Claude Code's own `/compact` when the reply is done. *Keep it whole* leaves the chat alone, and the question comes back only after 200,000 more tokens. A yes counts for that reply alone. What a person chose, `/router off` included, still holds when they reopen the chat.

**Changing the model by hand.** When re-reading the chat on the new model costs $0.25 or more, a short notice says how much. It never blocks the change.

**Plan limits.** When a 5-hour or weekly limit is nearly used up, or will not last at the person's pace, a notice says so once.

**A dashboard.** `/router dashboard` opens a pane with the person's own plan limit, chat size, model use and costs. It opens by itself once, the first time.

**A share card.** The dashboard can turn a person's totals into a picture they may choose to share, for example on LinkedIn. It is made on their computer, holds no messages, file names or project names, and is never sent anywhere by the router. It does show how much they use Claude Code and roughly what it costs. If that should not be public, set `sharePoster` to `false`.

Nothing else happens by default. No message is sized, no model or effort is changed, and no text is sent anywhere it was not already going.

## Data

| | Default | With trial features on |
|---|---|---|
| Stored on the person's computer | Counts, token totals, cost estimates per day, how test runs ended, how full each plan limit has been, how big chats are after compacting, and the names of connectors and skills used with how often. The name typed on a share card. With each chat: the size, model, cost and number of calls of its last 150 messages | Also the size, model and effort chosen for each message. The first 60 characters of the message only with `keepMessageText` |
| Sent to a model | Nothing extra | `useClassifier`, `judgeReactions` and `suggestFreshChat` send the message and the last 1,500 characters of the reply it answers to Haiku, through the account the session already uses |
| Sent anywhere else | Nothing | Nothing |

Turning `keepMessageText` off also removes text an earlier version stored, the next time a session starts. The store is a file in the person's Claude Code folder, under `plugins/store`.

`/router report` prints totals to share by hand: dates, counts, estimates and which settings are on. It has no names, paths, connector names or message text.

## Prices

Estimates start from Anthropic's list prices and are corrected by what Claude Code itself charges for each call. If you set negotiated rates in the managed setting `modelPricing`, the estimates move to them after a few calls. They are estimates, not a bill. On a subscription, use inside the plan is not billed in dollars at all.

## Rolling it out

In your managed settings:

```json
{
  "extraKnownMarketplaces": {
    "model-router": {
      "source": { "source": "github", "repo": "rkstudiof-cloud/model-router" }
    }
  },
  "enabledPlugins": { "model-router@model-router": true },
  "pluginConfigs": {
    "model-router@model-router": {
      "options": { "longChatTokens": 300000 }
    }
  }
}
```

- Write numbers without quotes. `"300000"` in quotes stops the whole plugin from loading.
- To keep control of versions, copy the repository into your organization and point `repo` at your copy.
- Claude Code documents `pluginConfigs` as a user or managed setting. **Not verified:** that a managed value stops a person from changing it. Check this on one computer first.
- `enabledPlugins` set to `false` removes it for everyone.

**You may not need the plugin.** If you would rather compact every long chat without asking, Claude Code can do that alone: set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in the managed `env`. The plugin is for showing the cost and leaving the choice to the person.

## Settings

On for everyone:

| Setting | Default | |
|---|---|---|
| `longChatTokens` | `300000` | Size at which it offers to compact. `0` turns the offer off; anything lower than `100000` counts as `100000` |
| `switchNotice` | `true` | Say what changing the model by hand costs |
| `limitWarnings` | `true` | Warn before a plan limit runs out |
| `sharePoster` | `true` | Offer the share card |
| `showBand` | `true` | Show the cost of a long chat above the prompt |

Trial features, off for everyone:

| Setting | Why it is a trial |
|---|---|
| `suggestModels` | Keyword rules tuned on one person's messages, and unsure about 69% of them |
| `useClassifier` | 36 of 40 right in a small test labelled by the author. Adds up to 4 seconds to a message, and sends text to Haiku |
| `judgeReactions` | Agreed with a careful reading on 40 of 50 replies. Sends text to Haiku |
| `suggestFreshChat` | On 40 real messages it raised no false alarms, and missed the one separate task among them. Sends text to Haiku |
| `tryCheaper` | Asks to use a weaker model on real work now and then, to learn from the result |
| `offerAlwaysCompact` | Compacts without asking each time. Nobody has measured what the summaries lose |
| `keepMessageText` | Useful for looking into decisions; stores message text |

`maxTier`, `switchContextTokens`, `respectManualSwitch` and `escalateAfter` matter only with `suggestModels` on.

## Finding out whether it works

The evidence so far is one heavy user's month: re-reading long chats was 64% of the main-chat cost, and replaying it with every chat compacted at 300,000 tokens came out about a third cheaper. That is a best case. It assumes the person always says yes, and leaves out whatever Claude had to read again.

Before a wide rollout, run it for two weeks with 5 to 10 people:

1. Give everyone the plugin. For half of them set `longChatTokens` to `0`: it still counts, but offers nothing.
2. At the end, collect `/router report` from each person.
3. Compare estimated cost per turn between the halves. With OpenTelemetry on, check it against `claude_code.cost.usage`.
4. Ask those who compacted how often Claude had lost something they needed.

Keep it if cost per turn is clearly lower and few people lost work that mattered. If most people answer *Keep it whole*, raise `longChatTokens` or drop it.

## Before you approve it

- Have a person who did not write it review the code. It is about 3,000 lines in `hooks/`, with no dependencies and no network calls of its own. Independent AI reviews of 0.8.0 and 0.9.0 found about twenty defects in the drafts. They are fixed, most with a test, but that is not a substitute.
- It has been run in the real terminal app and in app-style sessions, against a stand-in for the API, including real compactions and reopened chats. Long daily use by several people has not been tested, nor how good the summaries are.
- Prices moving to negotiated rates is covered by tests, not yet by a run with a real `modelPricing` setting.
