---
description: "Settings panel of OpenAtelier over the canvas."
kind: "package-reference"
---

# @openatelier/settings

English | [中文](README.zh.md)

## Summary

This private browser plugin shows registered settings sections in a dialog over the canvas.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.settingsPanel`. Inject `settingsPanel` and call `open('models')` to configure a model. The gear on the bars and the `settings.open` command resume the last section in this window, starting with General. The service, command and gear require `settings/describe` access.

## Understand the implementation

The dialog sorts `settings.section` registrations by order and delegates the selected editor to `settings.section.view`. Each plugin owns its editor and saves its own changes. The settings dialog closes before the underlying page receives a close command.

Once the session list is ready, the shell presents `settings.onboarding` steps in order when the command target is absent or blank. Steps control their own visibility and completion.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The selected section lasts only for the current access grant and plugin lifetime.

### Dev Note

The package is private and is not published.
