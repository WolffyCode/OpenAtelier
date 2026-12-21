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

Follow the catalog with a Host and an optional working directory. The stream starts with a baseline and continues with upserts. Request an explicit refresh through the same catalog. Follow the Session view per installation. Create a Session with the directory's reservation, then send its first message separately. Register the plugin after the Paseo runtime and the directory: it registers Claude Code as one provider of this installation, and unregisters it with its effect. Follow a Session's conversation, answer its open requests and stop its turn through the provider's channel.

## Understand the implementation

The daemon resolves the executable. The catalog subscribes to snapshot updates for the global catalog and the directory, then reads both. Of two snapshots for one scope, the one the daemon produced later wins. The catalog checks the installation only for an enabled source and reads the account only for an installed command. It checks both again after an explicit refresh of the same directory on the same connection, and when the source is enabled again. A result that a later refresh or a disabled source overtakes is dropped. The account comes from the Auth row of the daemon's diagnostic, which runs up to the rows the daemon appends. Only one Auth row whose whole value is JSON with a boolean `loggedIn` counts. Any other output reads as unknown. Create and send are offered once the account is signed in or unknown, never while it is being checked or after a confirmed sign-out. Plan mode is removed from the offered modes and defaults.

Every snapshot that starts or ends loading is reported to the runtime's exit protection when it arrives, whether or not a reader has taken it. If a probe is still loading when the reader leaves, the catalog keeps listening until that probe ends or the connection is replaced. The diagnostic makes the daemon refresh its global snapshot, so the account read is protected until the daemon answers. A refresh is protected from its request until the daemon answers. A refresh of a disabled source probes nothing. A lost connection reports the agent unreachable until another lease brings the daemon back. Nothing from that connection is asked for or published afterwards. The entry never includes diagnostic text or executable paths.

The Session view lists every page of Claude agents, archived ones included, and then applies the daemon's upserts and removals. Each agent maps to a native reference under this installation. The `oa.sessionId` agent metadata carries the Session id the directory reserved. Creation first checks the selected model and mode against the current snapshot for the directory. Plan mode is refused. Without a selection the default model is used with Claude Code's mode that asks before each tool use, whatever the daemon's own default mode is, and creation fails when either is not offered. The catalog shows that mode as the default; the other offered modes stay choosable. It then opens the directory and creates an agent with no prompt and no title, under an idempotency key derived from the reservation. Delivery reuses the directory's message id, so the daemon's receipt for that id prevents a second delivery. A busy agent is refused instead of interrupted or queued, unless its newest turn holds this message. Such a retry goes to the daemon, which answers it from the receipt. A delivery holds its agent from the moment it is requested. Until the daemon answers for that message, any other message to the agent is refused as busy. A delivery that failed in transit keeps the hold, because its turn may still start later. The hold ends when a retry of the same message is answered or the agent's history shows the message. A new message checks the history before it takes over the hold, and every other message is refused while it checks. It takes over only if the hold is still the one it checked; when the held message was released meanwhile and a third message took the agent, the new message is refused as busy. An answer for a message stays final, so a failure of an earlier attempt that arrives later does not undo it. The hold covers one registration of the provider. The directory keeps the lasting record of a send with an unknown outcome.

The account read is shared by the catalog and the Sessions on one connection. Creation and delivery wait for a read in progress and are refused with login-required for a confirmed sign-out. A read that a refresh replaced while it was awaited is not used, and the write waits for the newer read. Each write checks the account again right before it goes out. When the read finds a sign-out, every Session withdraws sending, and a later read restores it. Every live catalog view on the connection shows the latest account, while installation, models and modes stay per directory. A request reaches the daemon only through its guard, and nothing is awaited between a check and what it guards. The guard checks that the caller still waits, that the connection is the one the request started on, and that what the request relies on is still its own, such as the hold it is checking. It hands the client only to a callback that runs right after the check. An awaited value is handed out only by a `take` that checks again as the value is used. A request also checks right before it takes over a hold. What goes out is checked where it goes out. A frame is built in the same synchronous run that hands it to the reader, so no frame comes from a lost connection or reaches a reader who left, and each shows the account as it is then. A stream's failure goes out the same way. A request's outcome passes one gate in the synchronous run that settles it. Before anything is written, a caller who left gets the cancellation and a lost connection reads offline. Once a write was given to the daemon, the outcome is reported as it happened. The account is interpreted only in the same synchronous run as the check that its read is still current, and a write goes out in that run. A sign-out found by a read that a refresh replaced refuses nothing, even when the refresh comes after the refusal was concluded but before it went out: the request joins the newer read. A view that resumes after its connection was replaced changes nothing shared, so it cannot make the newer connection read the account again. An agent created while the account turned signed out, or after its connection was lost, keeps its Session but offers no sending. A read that outlives its connection neither reads again on it nor publishes anything. Only a refresh on the same live connection makes a waiter join the newer read. A lookup that fails or answers late after its connection was lost reports offline. A write that may already have reached the daemon reports an unknown outcome instead of a failure.

The conversation subscribes to the agent's timeline first and then reads the newest whole turns, so nothing published in between is lost. Live events already in that window are dropped. Each later event folds into the rows the way the daemon folds its pages: later states of a tool call update its row in the same turn, and chunks of one reply or one thought extend the row they directly follow. Each row keeps the id of its first event, so a chunk and a later window agree on the row. A missing event, another timeline, a replacement or a rewind that does not directly follow makes the reader start again from a fresh window, and so does a reader that falls too far behind. A rewind in order retires the rows anchored in its range. Each follow starts with a window, because nothing is kept per reader. The cursor is bound to the connection and the timeline. Open requests come with the window, follow the request and resolution events, and are cleared when the turn ends. A turn that fails shows as a `turn-failed` row.

When a program drives Claude Code it skips its own trust question and runs the hooks and MCP servers of the directory. The provider lists them from the project settings and every `.mcp.json` upward, and reads where the user already trusted a directory from Claude Code's state file. It writes to none of these files.

Paseo's history does not tell a stopped turn from a finished one. A stop therefore marks the turn in the agent's metadata, and every reader gets a `turn-end` row with the reason `cancelled` right after the turn's last row.

History before the window is read by whole turns, and a search covers the whole history. A row id carries its timeline, so asking for what came before a row of replaced history is refused as stale.

A permission request offers a single allow and a refusal. Option ids are made for that request alone. A request whose material is incomplete can only be refused, and so can a plan, because approving it would raise the Session's mode. A question is keyed by its full text, as Claude reads the answers. Each question needs an answer, a single choice takes one option or the free text, and an answer that does not fit is refused before it reaches the daemon. Two answers to one request are handled in turn, and the later one finds the request answered and is stale. An answer whose confirmation does not arrive reports an unknown outcome and is never sent again on its own. A stop only means the daemon took the request.

A send that is refused with any code other than an unknown outcome was refused before the daemon was given the message: busy, signed out, offline, invalid, not found and unsupported all come from checks before delivery. Once the message is handed over, a failure reports an unknown outcome, unless the daemon itself answers with a conflict for the message id. The directory relies on this to tell a first delivery that failed from one that may have arrived.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. The tests use synthetic output and never run a real account command. The fake daemon tests cover mapping and ordering only. Source inspection of Paseo 0.22.2 (Claude provider and model discovery) indicates that a missing command prevents SDK launch. Native SDK package resolution in a released worker remains untested.
- Through an Anthropic-compatible relay with its token in the provider settings, `claude auth status` reports signed in, so the catalog shows the account as signed in. 〔Inference〕 This follows from Claude Code having its own configuration directory there. Recheck the login probe with a real Claude account.
- The provider emits no turn-end row: Paseo ends a turn with a stream event that its history pages do not keep, so a window could not carry it. A client tells that a turn ended from the Session status returning to idle. Whether the conversation needs such a row is decided with the interface in 0312.
- The private daemon always starts Paseo 0.22.2's twenty-one built-in plugins (usage sources, other providers, tunnel providers, worktree include). `pluginsEnabled: false` only stops third-party plugins, and the release has no setting for the built-in ones.
- Paseo 0.22.2 reports some ordinary refusals of a request as a plain error without a code, so a refused write reads as an unknown outcome. The provider never resends on that basis.
- Paseo's Claude tool details do not say where a command runs, and Claude Code keeps its shell's directory across commands. Such a request can be approved. It carries `directoryUnknown`, and never the Session's directory as a `cwd`.
- A plan cannot be approved here. The refusal tells Claude that this version does not approve plans. Plan mode is not offered at creation, so such requests are rare.
- A call whose own input widens its effect beyond what Paseo's tool detail shows can only be refused: an Edit that replaces every match, or a shell command that runs in the background, outside the sandbox or with other text than shown. Paseo 0.22.2 drops these fields from the detail, so approving would allow more than the user saw.
- Renaming, archiving, restoring and marking read are not offered for Claude Sessions, and the provider refuses them as unsupported.
- A reader always starts from a window of the newest whole turns. Earlier history and resuming from a cursor are deferred.
- While a refresh reads the account again, the catalog and the Sessions keep showing the previous read until the new one finishes. Writes wait for the new read.
- A send judges whether the agent is busy from the status it read before the account check. Only this provider drives the private daemon, and its hold lets one message at a time through to an agent, so no other turn can start in between.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS. The interleaving tests enumerate every schedule within a fixed number of deviations from a default order, so a failure names the exact schedule.

`tests/real-glm.host.spec.ts` runs the whole flow on the real `claude` command through an Anthropic-compatible relay. It runs only with `OA_REAL_CLAUDE_GLM=1` on a machine whose Paseo configuration has the relay entry, reads that one entry, keeps it in a private daemon home that is removed afterwards, and writes evidence with the credentials replaced by `<redacted>`. It is not part of the default run. The redaction replaces each value of the entry's environment and the host of each URL in it, exactly as written; it leaves a value shorter than eight characters, a host name that appears without its port when the URL has one, and a host name in other letter case, none of which the relay entry has.

To accept a release, run it once by hand on the release commit:

1. Check out the commit, use the pinned Node and run `pnpm install --frozen-lockfile`.
2. Put the `claude` command on `PATH`, and keep the relay entry in `~/.paseo/config.json` under `agents.providers["glm-opencodebay"]`. The test reads nothing else from that file.
3. Remove every `PASEO_*`, `DSH_*` and `OA_*` variable from the shell.
4. Run `OA_REAL_CLAUDE_GLM=1 pnpm exec vitest run packages/oa/agent-directory-paseo/tests/real-glm.host.spec.ts --maxWorkers=1`. It takes about three minutes.
5. Check that both tests pass, that the `oa-real-glm-evidence-*` directory in the temporary directory holds the steps, frames and daemon logs with every credential written as `<redacted>`, and that no other `oa-real-glm-*` directory is left.
