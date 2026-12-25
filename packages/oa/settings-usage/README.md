---
description: "The ledger of model calls behind the Usage page of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-usage

English | [中文](README.zh.md)

## Summary

This private Host plugin keeps a ledger of the model calls of every conversation in OpenAtelier, whichever CLI made them: when, on which model provider and model, how many tokens and what that cost.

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
| `settleMs` | Milliseconds from the end of a turn until its calls are read. Defaults to 500. |
| `liveMs` | Milliseconds between two readings of a turn that runs. Defaults to 20000. |
| `retryMs` | Milliseconds until a conversation that could not be read is tried again. Defaults to 300000. |

<a id="understand-the-implementation"></a>
## Understand the implementation

`Recorder` follows the conversations of the agent directory and reads their calls with `usage.calls`, going on from the mark of the last reading. Each agent's own package knows its records: Claude Code's transcripts, Codex's rollout files, the event log of DeepSeek's agent. The first time, every conversation there is is read, the newest first.

`Ledger` keeps one row for each call under a key that stays the same however often the call is read. The calls and the mark are written in one transaction, so an end in between neither loses nor repeats any. A call that is there already keeps its conversation, provider and price; only its numbers are replaced. Sums for each quarter of an hour are kept beside the calls and in memory.

A provider with an address is known by the host name, so several CLIs that use it count as one. An account that is signed in to, or a command that starts a CLI, stands for itself.

The price of a call is settled when it is written: the user's own, or else the one listed by the company that made the model, taken from the catalog of `@earendil-works/pi-ai`. A relay has no listed price. DeepSeek charges half outside its busy hours in Beijing, which `holidays.ts` helps to tell. Calls without a price get one as soon as it is known; a price that is there is not changed.

Records that are not written in a known way, or may not be read, leave a gap that is kept with its conversation. Reading starts there again until it succeeds.

<a id="model-experience"></a>
## Model Experience

None, as the package only reads what calls used after they were made.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Calls of a conversation that changed its provider before the first reading all go to the provider it is on then.
- The call that names a DeepSeek conversation leaves no usage in its log and is not counted.
- Claude's price for an hour of caching and the higher prices of a fast mode are not told apart, so those calls are estimated too low.
- Weekends always count as DeepSeek's cheaper hours, also the ones worked in place of a holiday.
- Codex's compressed rollout files are not read.

<a id="dev-note"></a>
### Dev Note

China's statutory holidays are announced each November and have to be added to `holidays.ts`.
