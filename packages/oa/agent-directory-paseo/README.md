---
description: "Run command-line agents in the private Paseo daemon."
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

English | [中文](README.zh.md)

## Summary

The Host runs command-line agents in the private daemon. A module describes one agent, and this package turns the description into a directory provider with a catalog, Sessions and conversations.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Follow the catalog with a Host and an optional working directory. The stream starts with a baseline and continues with upserts. Request an explicit refresh through the same catalog. Follow the Session view per installation. Create a Session with the directory's reservation, then send its first message separately. The plugin provides `oaPaseoAgents`. A module registers one `PaseoAgent` with it for as long as the module is loaded, so each agent can be removed without the others. The description holds what the daemon does not know: its connections besides the user's own account, the default mode and the one that plans, the commands OpenAtelier carries out itself, how to read the account from the daemon's diagnostic, what a request leaves out, which lasting approvals and modes go with it, and the shape of questions and answers. `@openatelier/agent-directory-paseo/parsing` holds the readers of settings and requests that the modules share. Follow a Session's conversation, answer its open requests and stop its turn through the provider's channel.

## Understand the implementation

The daemon resolves the executable. The catalog subscribes to snapshot updates for the global catalog and the directory, then reads both. Of two snapshots for one scope, the one the daemon produced later wins. The catalog checks the installation only for an enabled source and reads the account only for an installed command. It checks both again after an explicit refresh of the same directory on the same connection, and when the source is enabled again. A result that a later refresh or a disabled source overtakes is dropped. The agent's description reads the account from the daemon's diagnostic, and anything it does not expect is unknown. Create and send are offered once the account is signed in or unknown, never while it is being checked or after a confirmed sign-out.

Every snapshot that starts or ends loading is reported to the runtime's exit protection when it arrives, whether or not a reader has taken it. If a probe is still loading when the reader leaves, the catalog keeps listening until that probe ends or the connection is replaced. The diagnostic makes the daemon refresh its global snapshot, so the account read is protected until the daemon answers. A refresh is protected from its request until the daemon answers. A refresh of a disabled source probes nothing. A lost connection reports the agent unreachable until another lease brings the daemon back. Nothing from that connection is asked for or published afterwards. The entry never includes diagnostic text or executable paths.

The Session view lists every page of the daemon's agents, archived ones included, keeps those of its own provider, and then applies the daemon's upserts and removals. Each agent maps to a native reference under this installation. The `oa.sessionId` agent metadata carries the Session id the directory reserved. Creation first checks the selected model and mode against the current snapshot for the directory. Without a selection the default model is used with the mode the description names, whatever the daemon's own default mode is, and creation fails when either is not offered. The catalog shows that mode as the default; the other offered modes stay choosable. It then opens the directory and creates an agent with no prompt and no title, under an idempotency key derived from the reservation. Delivery reuses the directory's message id, so the daemon's receipt for that id prevents a second delivery. A plain send to a busy agent is refused, unless its newest turn holds this message. With `whenBusy` the message waits in the daemon's queue, joins the running turn or replaces it. Such a retry goes to the daemon, which answers it from the receipt. A delivery holds its agent from the moment it is requested. Until the daemon answers for that message, any other message to the agent is refused as busy. A delivery that failed in transit keeps the hold, because its turn may still start later. The hold ends when a retry of the same message is answered or the agent's history shows the message. A new message checks the history before it takes over the hold, and every other message is refused while it checks. It takes over only if the hold is still the one it checked; when the held message was released meanwhile and a third message took the agent, the new message is refused as busy. An answer for a message stays final, so a failure of an earlier attempt that arrives later does not undo it. The hold covers one registration of the provider. The directory keeps the lasting record of a send with an unknown outcome.

The account read is shared by the catalog and the Sessions on one connection. Creation and delivery wait for a read in progress and are refused with login-required for a confirmed sign-out. A read that a refresh replaced while it was awaited is not used, and the write waits for the newer read. Each write checks the account again right before it goes out. When the read finds a sign-out, every Session withdraws sending, and a later read restores it. Every live catalog view on the connection shows the latest account, while installation, models and modes stay per directory. A request reaches the daemon only through its guard, and nothing is awaited between a check and what it guards. The guard checks that the caller still waits, that the connection is the one the request started on, and that what the request relies on is still its own, such as the hold it is checking. It hands the client only to a callback that runs right after the check. An awaited value is handed out only by a `take` that checks again as the value is used. A request also checks right before it takes over a hold. What goes out is checked where it goes out. A frame is built in the same synchronous run that hands it to the reader, so no frame comes from a lost connection or reaches a reader who left, and each shows the account as it is then. A stream's failure goes out the same way. A request's outcome passes one gate in the synchronous run that settles it. Before anything is written, a caller who left gets the cancellation and a lost connection reads offline. Once a write was given to the daemon, the outcome is reported as it happened. The account is interpreted only in the same synchronous run as the check that its read is still current, and a write goes out in that run. A sign-out found by a read that a refresh replaced refuses nothing, even when the refresh comes after the refusal was concluded but before it went out: the request joins the newer read. A view that resumes after its connection was replaced changes nothing shared, so it cannot make the newer connection read the account again. An agent created while the account turned signed out, or after its connection was lost, keeps its Session but offers no sending. A read that outlives its connection neither reads again on it nor publishes anything. Only a refresh on the same live connection makes a waiter join the newer read. A lookup that fails or answers late after its connection was lost reports offline. A write that may already have reached the daemon reports an unknown outcome instead of a failure.

A Session may run on another connection, such as a relay. The agent's metadata names the connection. Before a creation and before each message, the provider reads the connection's key again and hands its environment to the runtime's plugin in the daemon, so a changed key takes effect with the next process. These Sessions do not depend on the agent's own account. Without a key the request is refused, and a Session whose connection was removed keeps its history and takes no message.

The conversation subscribes to the agent's timeline first and then reads the newest whole turns, so nothing published in between is lost. Live events already in that window are dropped. Each later event folds into the rows the way the daemon folds its pages: later states of a tool call update its row in the same turn, chunks of one reply or one thought extend the row they directly follow, and the end of a compaction completes the row of its start. Each row keeps the id of its first event, so a chunk and a later window agree on the row. A missing event, another timeline, a replacement or a rewind that does not directly follow makes the reader start again from a fresh window, and so does a reader that falls too far behind. A rewind in order retires the rows anchored in its range. Each follow starts with a window, because nothing is kept per reader. The cursor is bound to the connection and the timeline. Open requests come with the window, follow the request and resolution events, and are cleared when the turn ends. A turn that fails shows as a `turn-failed` row.

Paseo's history does not tell a stopped turn from a finished one. A stop therefore marks the turn in the agent's metadata, and so does a reader that sees a turn canceled in another way, and every reader gets a `turn-end` row with the reason `cancelled` right after the turn's last row. A call the user refused reads there like one that failed, so a refusal marks it the same way, and its row carries the outcome `denied`. Paseo also drops where a Grep or Glob looks. The request for one that needs approval says it, so the request and the call's row show it, and the metadata keeps it. A search that needed no approval says no place.

History before the window is read by whole turns, and a search covers the whole history. A row id carries its timeline, so asking for what came before a row of replaced history is refused as stale.

The daemon keeps the queue, and stopping a turn holds it until another message is sent or one that waits is sent on. The daemon sends what waits together, as one turn. Taking a message back or sending it on fails as stale once it left the queue. A Session shows the user's messages there, not the reports of other agents.

Mode, model, thinking level and the agent's own switches are read again after each change made here, each update of the agent and each turn end, and a reader gets them only when they differ. A change is checked against what is offered then. Moving to another connection is only possible between turns: the provider marks the agent, has the daemon start it anew from its history, and chooses the connection's default model. When it does not start, the earlier mark comes back. The agent's commands are asked once per reader while it runs, and a directory without a Session is asked through a draft, which starts the agent there. A command OpenAtelier has an action for is never sent as text.

The daemon's history keeps the typed text of a message and its images, not what else was attached. Files and excerpts of code therefore go into the text, after what the user typed, in a form that is read back into attachments (`src/message.ts`). An image is refused when the daemon would drop it for its type. Images stand as links in the history and in the queue. Claude Code opens a file named after an `@` only in the last block of a message, and the daemon puts images after the text, so a message with images names its files once more at the end.

A permission request offers a single allow and a refusal, the lasting approvals the description reads from the request, and the modes to go on in. A lasting approval sends exactly the rule it shows. Option ids are made for that request alone. A request whose material is incomplete can only be refused, and so can a change of several files whose diff does not say which file each part is of. A plan is only approved together with a mode. The daemon picks one itself when it approves a plan, so the chosen one is set right after, and the agent is stopped when that fails. A refusal carries the user's note to the agent. Each required question needs an answer, a single choice takes one option or the free text, and an answer that does not fit is refused before it reaches the daemon. Two answers to one request are handled in turn, and the later one finds the request answered and is stale. An answer whose confirmation does not arrive reports an unknown outcome and is never sent again on its own. A stop only means the daemon took the request.

A send that is refused with any code other than an unknown outcome was refused before the daemon was given the message: busy, signed out, offline, invalid, not found and unsupported all come from checks before delivery. Once the message is handed over, a failure reports an unknown outcome, unless the daemon itself answers with a conflict for the message id. The directory relies on this to tell a first delivery that failed from one that may have arrived.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The fake daemon tests cover mapping and ordering only. Native SDK package resolution in a released worker remains untested.
- Paseo's tool details may not say where a command runs. Such a request can be approved. It carries `directoryUnknown`, and never the Session's directory as a `cwd`.
- The private daemon always starts Paseo 0.22.2's twenty-one built-in plugins (usage sources, other providers, tunnel providers, worktree include). `pluginsEnabled: false` only stops third-party plugins, and the release has no setting for the built-in ones.
- Paseo 0.22.2 reports some ordinary refusals of a request as a plain error without a code, so a refused write reads as an unknown outcome. The provider never resends on that basis.
- Paseo's own history keeps the text of an answer the user typed hidden. It is replaced only where it is shown.
- When a plan is approved, Paseo 0.22.2 first allows edits by itself, and the mode the user chose is set right after. An edit the agent made in between would not be asked about. The agent has to ask its model before its next call, which takes longer than setting the mode did in every run, but nothing guarantees it.
- A message that joins a turn waiting for an approval has Paseo refuse that request first.
- A stopped turn leaves one mark in the agent's metadata, which is never removed.
- A reader always starts from a window of the newest whole turns. Resuming from a cursor is deferred.
- While a refresh reads the account again, the catalog and the Sessions keep showing the previous read until the new one finishes. Writes wait for the new read.
- A send judges whether the agent is busy from the status it read before the account check. Only this provider drives the private daemon, and its hold lets one message at a time through to an agent, so no other turn can start in between.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS. The interleaving tests enumerate every schedule within a fixed number of deviations from a default order, so a failure names the exact schedule.
