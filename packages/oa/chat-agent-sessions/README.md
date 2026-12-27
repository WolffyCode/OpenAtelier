---
description: "Conversations of the agent directory in the interface every OpenAtelier conversation uses."
kind: "package-reference"
---

# @openatelier/chat-agent-sessions

English | [中文](README.zh.md)

## Summary

This private browser plugin shows the conversations of every agent in the directory with the interface DSH conversations use. It is the only package that translates between the public agent protocol and DSH, and nothing in it depends on which agent a conversation belongs to.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Inject `agentSessions` and import its types from `./client/service`. `agents` lists what the Host offers, `sessions` the directory's own description of each Session, and `choices` the agent chosen for each blank conversation. `choose(draft, choice)` picks the agent that starts a blank conversation; its Session is made when the first message is sent. The interface that owns the tabs registers `showStarted` and has them show that Session in place of the draft. `states` tells what holds now for each open Session, `planReviews` holds the plans that wait for approval by the address their card opens them under, without those answered, `configure` has it go on with other settings, and `onCommand(action, run)` carries out what a command after `/` stands for. `setArchived` puts a Session away or brings it back, and `refresh` looks for agents again. `copyDraft(from, to)` has a blank conversation in another directory start exactly as this one was to, and tells what that directory is known not to offer. A switch or definition that turns out not to be offered when the first message is sent is taken out and named, and nothing starts until the user sends again.

## Understand the implementation

Every subject has a folder. Its `register.ts` puts its views into the interface, its `*-service.ts` holds its part of `ctx.agentSessions` with the types, and its `locales.ts` its words. `index.ts` makes what they share (`window-parts.ts`) and calls them; `service.ts` and `locales.ts` join the parts. `source.ts` does the same for the Sessions: `directory/session-list.ts` has the list, `send/` and `queue/waiting.ts` the messages, `settings/session-settings.ts` what a conversation runs with, and `transcript/session-log.ts` the open conversations.

`AgentSessions` (`source.ts`) registers with `ctx.sessionSources`: it lists the directory's Sessions in `ctx.sessions` and answers the calls about them. It also tells `ctx.remoteAccess` which endpoints each Session takes, from the actions the directory reports, so the interface leaves out the controls of everything else. `AgentDrafts` (`directory/drafts.ts`) replaces the delivery of a blank conversation's composer through `ctx.conversation.senders`. `AgentRequests` (`requests.ts`) shows approvals and questions on DSH's own card and panel; an approval for changing files carries what would change.

`AgentDeliveries` (`directory/deliveries.ts`) keeps each message until it is certain what became of it, across a reload too. A message whose delivery is unclear holds up every later one of its Session, so it is looked up when the send returns, when the index lists it and when its conversation opens. One that arrived leaves the composer; one that did not goes back to it, or waits above it (`dock/`) when the user is writing something else. While nobody can tell, the user can send it again under its first id, which the directory never delivers twice.

Changing a connection that shares the conversation is ordered after the current delivery. The divider follows the last prompt in the conversation, identified by its receipt until the timeline catches up. A queued or refused message does not move the divider.

`AgentCommands` (`directory/commands.ts`) lists what the agent offers after `/`, for a blank conversation too. The agent's own commands are sent as text; one that names an action of the interface is run by whoever registered it, and is left out while nobody did. What such a one does and what may follow it is said here by its action, in the language of the interface; the agent's own commands keep the agent's words. `AgentReading` (`directory/reading.ts`) tells `uiSession.sessionStatus` of replies the user has not seen.

Choosing an agent command fills in its name and a space. The next submission sends the line. The send shortcut is independent of busy delivery. With Ctrl or Cmd required for sending, Enter inserts a line break. Workspace totals come from the current checkout and the panel reads file changes when opened. A failed stop can be dismissed after the background command exits.

A conversation goes to another agent, or to a connection that keeps its conversations elsewhere, with its next message. Until then the choice is kept in this window alone (`moves`, `planMove`; `directory/moves.ts`), so nothing moves by itself, and it is gone once no tab shows the conversation. A message sent while a turn runs waits for its end in the queue and takes the choice with it. When the other one does not start, the conversation stays, and the message with its attachments is in the composer again. In the conversation a line says who went on from there and what they were given (`notice/MoveDivider.tsx`), and the line above each turn names who answered it once that was not always the same one (`turns/TurnHeader.tsx`).

What waits is kept by the agent's daemon, and `AgentQueue` (`directory/queue.ts`) passes on what the user does with it. The strip above the composer (`queue/QueueStrip.tsx`) takes the place of DSH's in the same slot: it says where a message takes the conversation or who it is from, sends one together with the ones ahead of it, and takes one of the user's back into the composer, in place of what is there (`queue/taken-back.ts`). What Enter does while a turn runs is `BusyEnter` (`queue/busy-enter.ts`): DSH's composer knows two ways and keeps which of them plain Enter is, and this package keeps the third, to interrupt, beside it. The row for it is on the Conversations page of the settings. A turn that failed says why and never sends anything again: where the allowance is used up it offers to go on with another agent or to go back to the one before, with the message in the composer, and where the context is full to compact it.

The modes of every agent go by the same four names, with a line on how that agent keeps to the level (`modes/`). They are worded by level and practice, never by agent, for the composer, the approval card and the advanced settings alike (`modeWords`). A mode nothing is known of keeps the agent's own name, with a warning. The switches known here, such as the fast mode, are worded in one place too, with their values (`switches/`, `switchWords`), by id and never by agent; any other keeps what the agent says. Planning first is one of them, found by its category; `/plan` turns it on, before the first message too. The card of a plan opens with the mode chosen for the conversation, whichever that is. Going on in another one that may act without asking is confirmed first.

The first message starts the agent, which takes seconds. The draft shows it at once, with the running status, and its composer is empty meanwhile (`AgentDrafts.start`, by `SubmissionHandle.show`). The new conversation is sent the message before it takes the draft's place in the tab, so the message is there throughout. When the agent does not start, the message leaves the conversation, the composer has the text and attachments again, and says what went wrong until the user closes it.

The clock starts with the prompt and follows reported turn boundaries, including late reports after the turn closes. Missing boundaries use the first and last content timestamps. Journal receipt time never supplies a boundary. The chat preferences let the reader start new reasoning blocks expanded. Each block keeps its own manual choice as it streams.

`RowTranscript` (`transcript/transcript.ts`) reads rows as DSH Session events. DSH appends to a log while a row can change in place, so a change that further events cannot tell opens the window again, numbered on from the one it replaces. A window with rows starts at a high number, which leaves room below it for the turns loaded later.

One row of pills above the composer (`dock/PillDock.tsx`) shows the goal, the subagents, the background commands and the to-do list of a conversation, whichever agent runs it. The facts come from the state of its Session in the directory (`dock/agent-pills.ts`), the to-do list from DSH's `todos` projection. A goal is changed by the agent's own command, sent as the user's message, and edited in the composer. While a request waits for the user it cannot be paused, resumed or ended: Paseo has Claude refuse the request when a message is sent into the turn. An agent without a pause cannot have it ended during a turn either, as it may read the command as plain words. The step that starts a subagent (`tasks/TaskCall.tsx`) is DSH's `ToolRow`; it opens the subagent's conversation, where `tasks/TaskBar.tsx` takes the composer's place and `tasks/TaskBrief.tsx` says above everything it was given that the main conversation did so; what DSH's own subagent is given is no user message, so `tasks/TaskTrigger.tsx` draws it and leaves any other start of a turn to DSH. `mark.tsx` provides the mark of the agent that DSH draws in the running status and on those steps.

What a tool gave back is told in the form its DSH view draws: a command with its exit code, a file with the agent's line numbers, a web search with its pages. Output whose start was cut off says so, and a refused call and a stopped one say which of the two happened. A command that answers without the model is told as DSH tells its own, and a remark of the agent has a row of this package (`notice/`).

Failures are said in the user's words (`errors.ts`); the Host's own messages are for logs. Copy exists in the eight languages of the interface.

An agent that is away because an earlier background process has not ended yet is looked for again every ten seconds (`directory/leaving.ts`), as nothing tells when that is over.

## Model Experience

None, as the package passes the user's input to the agent directory as it is and draws what comes back.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Messages carry text only; attachments are refused.
- A queued message that was changed waits behind the others, and the order of the queue cannot be changed.
- An agent's own switches are not shown.
- Images are checked against the limits of the agent the conversation is with while they are added, and against those of the one it goes to when the message is sent.
- Whether an agent of the directory reached its goal is not known, so the goal stays until the user ends it. One the agent set itself is not shown.
- What a background command of the directory's agents wrote is not shown while it runs.
- What a turn used is told for Claude Code only, in its rounded figures and without the whole.

### Dev Note

The window suite runs a scripted agent (`tests/support/scripted-agent.mjs`) through the real directory.
