---
description: "Notices of the OpenAtelier canvas: one way for a plugin, a card or the host to tell the user something."
kind: "package-reference"
---

# @openatelier/notices

English | [中文](README.zh.md)

## Summary

This private package is the one way a plugin, a card or the host itself tells the user something (S11 二): whoever has something to say posts a notice, and only the host decides how it shows. So far it holds the contract, `./client/contract`; the model and the plugin come next.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

A plugin takes its channel with `ctx.notices.channel(pluginId)`, registers its kinds with `registerKind({ kind, level, icon, tone, defaultEvent })` (`tone` names the color of the kind's square, which the host picks; a plugin cannot set a color), and posts, changes, withdraws and resolves its notices; `onAction` hears its notices' buttons. A notice is `action`, `info` or `quiet`, never above its kind's level. The notice center, the line rolling out of the bell and the canvas list read `ctx.noticeCenter`: the notices merged by group with whether each is read, the bell's count, the rolling line, do not disturb, each canvas's most urgent unread level, and the commands to read, clear, press a button and open a notice.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Only the contract is here; nothing provides `ctx.notices` or `ctx.noticeCenter` yet.

### Dev Note

The package is private and is not published.
