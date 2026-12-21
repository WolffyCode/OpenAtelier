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

Inject `agentSessions` and import its types from `./client/service`. `agents` lists what the Host offers, `sessions` the directory's own description of each Session, and `choices` the agent chosen for each blank conversation. `choose(draft, choice)` picks the agent that starts a blank conversation; its Session is made when the first message is sent. The interface that owns the tabs registers `showStarted` and has them show that Session in place of the draft. `setArchived` puts a Session away or brings it back, and `refresh` looks for agents again.

An agent whose catalog entry says `embedded` brings its own conversations, so its Sessions are left to DSH.

## Understand the implementation

`AgentSessions` (`source.ts`) registers with `ctx.sessionSources`: it lists the directory's Sessions in `ctx.sessions` and answers the calls about them. It also tells `ctx.remoteAccess` which endpoints each Session takes, from the actions the directory reports, so the interface leaves out the controls of everything else. `AgentDrafts` (`directory/drafts.ts`) replaces the delivery of a blank conversation's composer through `ctx.conversation.senders`. `AgentRequests` (`requests.ts`) shows approvals and questions on DSH's own card and panel; an approval for changing files carries what would change.

`AgentDeliveries` (`directory/deliveries.ts`) keeps each message until it is certain what became of it, across a reload too. A message whose delivery is unclear holds up every later one of its Session, so it is looked up when the send returns, when the index lists it and when its conversation opens. One that arrived leaves the composer; one that did not goes back to it, or waits above it (`delivery/`) when the user is writing something else. While nobody can tell, the user can send it again under its first id, which the directory never delivers twice.

The directory refuses to start an agent where the user has not agreed to what the directory runs on its own. `askTrust` (`directory/trust.ts`) then asks in the draft's composer place, names the hooks, MCP servers and unreadable settings files, and the same creation is asked for again once the user trusts it.

`RowTranscript` (`transcript/transcript.ts`) reads rows as DSH Session events. DSH appends to a log while a row can change in place, so a change that further events cannot tell opens the window again, numbered on from the one it replaces. A window with rows starts at a high number, which leaves room below it for the turns loaded later.

What a tool gave back is told in the form its DSH view draws: a command with its exit code, a file with the agent's line numbers, a web search with its pages. Output whose start was cut off says so, and a refused call and a stopped one say which of the two happened. A command that answers without the model is told as DSH tells its own, and a remark of the agent has a row of this package (`notice/`).

Failures are said in the user's words (`errors.ts`); the Host's own messages are for logs. Copy exists in the eight languages of the interface.

## Model Experience

None, as the package passes the user's input to the agent directory as it is and draws what comes back.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A line that starts with `/` reaches the agent as it was typed; there is no list of commands to choose from.
- Messages carry text only; attachments are refused.
- A message sent while a turn runs waits for the agent to take it; queued messages are not listed.
- Model, mode and effort are fixed once a conversation started.
- Compactions are not drawn.

### Dev Note

The window suite runs a scripted agent (`tests/support/scripted-agent.mjs`) through the real directory.
