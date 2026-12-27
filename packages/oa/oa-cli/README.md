---
description: "The oa command of OpenAtelier."
kind: "package-reference"
---

# @openatelier/oa-cli

English | [中文](README.zh.md)

## Summary

The program behind the `oa` command, by which agents and people use OpenAtelier from a terminal.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Nothing can be run yet. What the program and the backend tell each other is declared in [`backend-contract`](../backend-contract/README.md) as `BackendAddress`, `OaCommand` and `OaCommandRoute`.

<a id="understand-the-implementation"></a>
## Understand the implementation

`oa` reads `run/backend.json` in the data folder to find the backend, and asks it who carries a command out. It never looks for another Paseo. `@getpaseo/cli` is pinned for development, to check the help texts against; the packaged application brings the official release itself.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The program has no commands yet.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
