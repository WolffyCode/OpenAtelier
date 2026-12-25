---
description: "The Usage page of the OpenAtelier settings, and the ledger of model calls behind it."
kind: "package-reference"
---

# @openatelier/settings-usage

English | [中文](README.zh.md)

## Summary

This private Host plugin keeps a ledger of the model calls of every conversation in OpenAtelier, whichever CLI made them: when, on which model provider and model, how many tokens and what that cost. It also fills the Usage page of the settings and the page of prices under it.
## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Load it with the agent directory and the model providers of the settings. The ledger is `oa/usage.sqlite` in `OA_DATA_ROOT`. It holds numbers, times and ids: no word of a conversation, no title and no folder.

| Field | Meaning |
|---|---|
| `prices` | What the user pays for a model of a provider, in US dollars for a million tokens, in place of the listed price. |
| `subscriptions` | Whether a provider is on a subscription, as the user said. By default accounts and commands are, and addresses are not. A change goes for earlier calls as well. |
| `currency` | Whether amounts are written in `CNY` or `USD`. Defaults to `CNY`. |
| `yuanPerDollar` | Yuan for a US dollar. Defaults to 7 and does not change on its own. |
| `showsEstimate` | Say what subscriptions would cost at list prices, apart from what is paid. Off by default. |
| `settleMs` | Milliseconds from the end of a turn until its calls are read. Defaults to 500. |
| `liveMs` | Milliseconds between two readings of a turn that runs. Defaults to 20000. |
| `retryMs` | Milliseconds until a conversation that could not be read is tried again. Defaults to 300000. |
| `reportMs` | Milliseconds between two reports to a page while calls keep coming. Defaults to 1000. What the user sets is told at once. |

The page of prices writes the first five to this plugin's own row of the configuration.

<a id="understand-the-implementation"></a>
## Understand the implementation

`Recorder` follows the conversations of the agent directory and reads their calls with `usage.calls`, going on from the mark of the last reading. Each agent's own package knows its records: Claude Code's transcripts and Codex's rollout files. The first time, every conversation there is is read, the newest first.

A conversation that moved to another CLI has a segment for each, and each is read by its own agent with a mark of its own. A call belongs to the CLI of its segment, and to the provider that segment was on at the time of the call. An ended segment is not read again once all of it was; while it cannot be read, the others go on, and a gap in it is told of its own CLI.

`Ledger` keeps one row for each call under a key that stays the same however often the call is read. The calls and the mark are written in one transaction, so an end in between neither loses nor repeats any. A call that is there already keeps its conversation, provider and price; only its numbers are replaced. Sums for each quarter of an hour are kept beside the calls and in memory.

A provider with an address is known by the host name, so several CLIs that use it count as one. An account that is signed in to, or a command that starts a CLI, stands for itself.

The price of a call is settled when it is written: the user's own, or else the one listed by the company that made the model, taken from the catalog of `@earendil-works/pi-ai`. A relay has no listed price. DeepSeek charges half outside its busy hours in Beijing, which `holidays.ts` helps to tell. Calls without a price get one as soon as it is known; a price that is there is not changed.

Records that are not written in a known way, or may not be read, leave a gap that is kept with its segment. Reading starts there again until it succeeds.

`Usage` answers the pages from these sums. `countUsage` goes over them once for the whole page: the totals, the picture of the days, the chart, the tables and what can be filtered by all come from the same sums, so they always add up. Days are cut by the Host's time zone and counted from 1970-01-01, so a change of the clock does not matter. The order CLIs, providers and models get their colors in is kept in the ledger, and so are the levels of the picture of the days: colors never change, and the levels are set anew on the first of each month.

In the browser, `UsageModel` holds one state of what is looked at, which the bar and the rows of the tables both change. Each change opens another `follow` stream, and the numbers before it stay until new ones come. The time range and whether tokens or money count are kept on the device; the filter is forgotten when the settings close. A change on the page of prices is shown first and saved then, so filling in four fields fast loses none.

<a id="model-experience"></a>
## Model Experience

None, as the package only reads what calls used after they were made.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Calls of a conversation that changed its provider before the first reading all go to the provider it is on then.
- Models the price catalog does not have yet are left out of what subscriptions would cost, which is then too low.
- Claude's price for an hour of caching and the higher prices of a fast mode are not told apart, so those calls are estimated too low.
- Weekends always count as DeepSeek's cheaper hours, also the ones worked in place of a holiday.

<a id="dev-note"></a>
### Dev Note

China's statutory holidays are announced each November and have to be added to `holidays.ts`.
