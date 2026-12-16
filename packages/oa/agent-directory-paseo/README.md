---
description: "Describe Claude Code from the private Paseo daemon."
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

English | [中文](README.zh.md)

## Summary

The Host describes Claude Code for each Host and working directory from the private daemon's snapshots, installation check and account status.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Follow the catalog with a Host and an optional working directory. The stream starts with a baseline and continues with upserts. Request an explicit refresh through the same catalog. Follow the Session view per installation. Create a Session with the directory's reservation, then send its first message separately.

## Understand the implementation

The daemon resolves the executable. The catalog subscribes to snapshot updates for the global catalog and the directory, then reads both. Of two snapshots for one scope, the one the daemon produced later wins. The catalog checks the installation only for an enabled source and reads the account only for an installed command. It checks both again after an explicit refresh of the same directory on the same connection, and when the source is enabled again. A result that a later refresh or a disabled source overtakes is dropped. The account comes from the Auth row of the daemon's diagnostic, which runs up to the rows the daemon appends. Only one Auth row whose whole value is JSON with a boolean `loggedIn` counts. Any other output reads as unknown. Create and send are offered once the account is signed in or unknown, never while it is being checked or after a confirmed sign-out. Plan mode is removed from the offered modes and defaults.

Every snapshot that starts or ends loading is reported to the runtime's exit protection when it arrives, whether or not a reader has taken it. If a probe is still loading when the reader leaves, the catalog keeps listening until that probe ends or the connection is replaced. The diagnostic makes the daemon refresh its global snapshot, so the account read is protected until the daemon answers. A refresh is protected from its request until the daemon answers. A refresh of a disabled source probes nothing. A lost connection reports the agent unreachable until another lease brings the daemon back. Nothing from that connection is asked for or published afterwards. The entry never includes diagnostic text or executable paths.

The Session view lists every page of Claude agents, archived ones included, and then applies the daemon's upserts and removals. Each agent maps to a native reference under this installation. The `oa.sessionId` agent metadata carries the Session id the directory reserved. Creation first checks the selected model and mode against the current snapshot for the directory. Plan mode is refused. Without a selection the default model and mode are used, and creation fails when either default is not offered. It then opens the directory and creates an agent with no prompt and no title, under an idempotency key derived from the reservation. Delivery reuses the directory's message id, so the daemon's receipt for that id prevents a second delivery. A busy agent is refused instead of interrupted or queued, unless its newest turn holds this message. Such a retry goes to the daemon, which answers it from the receipt. A delivery holds its agent from the moment it is requested. Until the daemon answers for that message, any other message to the agent is refused as busy. A delivery that failed in transit keeps the hold, because its turn may still start later. The hold ends when a retry of the same message is answered or the agent's history shows the message. A new message checks the history before it takes over the hold, and every other message is refused while it checks. It takes over only if the hold is still the one it checked; when the held message was released meanwhile and a third message took the agent, the new message is refused as busy. An answer for a message stays final, so a failure of an earlier attempt that arrives later does not undo it. The hold covers one registration of the provider. The directory keeps the lasting record of a send with an unknown outcome.

The account read is shared by the catalog and the Sessions on one connection. Creation and delivery wait for a read in progress and are refused with login-required for a confirmed sign-out. A read that a refresh replaced while it was awaited is not used, and the write waits for the newer read. Each write checks the account again right before it goes out. When the read finds a sign-out, every Session withdraws sending, and a later read restores it. Every live catalog view on the connection shows the latest account, while installation, models and modes stay per directory. A request reaches the daemon only through its guard, and nothing is awaited between a check and what it guards. The guard checks that the caller still waits, that the connection is the one the request started on, and that what the request relies on is still its own, such as the hold it is checking. It hands the client only to a callback that runs right after the check. An awaited value is handed out only by a `take` that checks again as the value is used. A request also checks right before it takes over a hold. What goes out is checked where it goes out. A frame is built in the same synchronous run that hands it to the reader, so no frame comes from a lost connection or reaches a reader who left, and each shows the account as it is then. A stream's failure goes out the same way. A request's outcome passes one gate in the synchronous run that settles it. Before anything is written, a caller who left gets the cancellation and a lost connection reads offline. Once a write was given to the daemon, the outcome is reported as it happened. The account is interpreted only in the same synchronous run as the check that its read is still current, and a write goes out in that run. A sign-out found by a read that a refresh replaced refuses nothing, even when the refresh comes after the refusal was concluded but before it went out: the request joins the newer read. A view that resumes after its connection was replaced changes nothing shared, so it cannot make the newer connection read the account again. An agent created while the account turned signed out, or after its connection was lost, keeps its Session but offers no sending. A read that outlives its connection neither reads again on it nor publishes anything. Only a refresh on the same live connection makes a waiter join the newer read. A lookup that fails or answers late after its connection was lost reports offline. A write that may already have reached the daemon reports an unknown outcome instead of a failure.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. The tests use synthetic output and never run a real account command. The fake daemon tests cover mapping and ordering only. Source inspection of Paseo 0.21.4 (f2d79300, Claude provider agent.ts lines 2185–2197, 2261–2277 and 4423–4452, model-discovery.ts line 67) indicates that a missing command prevents SDK launch. Native SDK package resolution in a released worker remains untested.
- Paseo 0.21.4 reports some ordinary refusals of a request as a plain error without a code, so a refused write reads as an unknown outcome. The provider never resends on that basis.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS. The interleaving tests enumerate every schedule within a fixed number of deviations from a default order, so a failure names the exact schedule.
