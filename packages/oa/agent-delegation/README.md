---
description: "Local CLI Session delegation."
kind: "package-reference"
---

# @openatelier/agent-delegation

English | [中文](README.zh.md)

## Summary

The desktop Host provides a loopback MCP endpoint to local CLI Sessions. A Session can create independent children and manage its descendants. The directory owns the links.

## Use this package

Register the plugin between the directory and the CLI providers. The Host injects `oaAgentDelegation` into the provider and supplies the launch URL and authorization header in memory. The key and port stay in the private data directory. The defaults for `maxDepth`, `maxRunning` and `maxOpen` are 2, 5 and 20. Set a limit to zero to block new children.

## Model Experience

The openatelier tools let a CLI choose a connection, delegate a task, send follow-ups and inspect, stop or archive its descendants. A child receives its prompt through the selected connection in its own Session. Tool calls cannot choose an elevated permission mode.

Before dispatch, the Host saves the parent, child, operation and message ids under `oa/delegations.json`. It follows the child even with no open view. It sends the requesting Session a notice for pending input and the result of the requested turn through the parent's connection. A stopped turn sends no update. The Host removes the wait after delivery or separation and reopens outstanding waits after a restart.

## Known Limitations and Deferred Work

Only local Claude Code and Codex Sessions participate. If the saved port is occupied, running agents need to restart to receive the new address.
