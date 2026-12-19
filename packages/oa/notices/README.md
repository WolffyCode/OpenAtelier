---
description: "Notices of the OpenAtelier canvas: one way for a plugin, a card or the host to tell the user something."
kind: "package-reference"
---

# @openatelier/notices

English | [中文](README.zh.md)

## Summary

This private package is the one way a plugin, a card or the host itself tells the user something (S11 二): whoever has something to say posts a notice, and only the host decides how it shows. The browser plugin (`./client`) provides `ctx.notices` and `ctx.noticeCenter` from one model, and hands the canvases their marks.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

A plugin takes its channel with `ctx.notices.channel(pluginId)`, registers its kinds with `registerKind({ kind, level, icon, tone, defaultEvent, goLabel? })` (`tone` names the color of the kind's square, which the host picks; a plugin cannot set a color; `goLabel` is the words of the one button on the amber line, 「去看看」 without one), and posts, changes, withdraws and resolves its notices; `onAction` hears its notices' buttons. A notice is `action`, `info` or `quiet`, never above its kind's level. The notice center, the line rolling out of the bell and the canvas list read `ctx.noticeCenter`: the notices merged by group with whether each is read, the bell's count, the rolling line, do not disturb, each canvas's most urgent unread level, and the commands to read, clear, press a button and open a notice.

## Understand the implementation

`NoticeModel` (`./client/model.ts`) holds every notice and is `ctx.noticeCenter`; the bell, the center and the dots only draw it, so the notices, the count and the marks stay while they are gone. A notice's key is its plugin's id and its own. A row draws at most two buttons, and a question picked from its choices up to four (`NOTICE_ACTIONS_MAX`, `QUESTION_CHOICES_MAX`); the host drops the rest. A Session's notices merge into one row, the newest on top; one asking something of the user stands alone until two seconds after it is resolved, showing what came of it. News about a Session or card being looked at (`ctx.canvas.view.seen`) is read as it comes and does not roll; a request is read only when opened or pressed. When a Session loses its last card, its news goes and its requests stay. Opening a notice goes to its only card, opens a card on the canvas shown when it has none, or returns the cards to choose from, the one picked last first (`./client/canvas-places.ts` switches canvas and reveals through `ctx.canvas` and `ctx.canvases`). The rolling line (`./client/rolling.ts`) takes notices arriving within 1.5 seconds on one line, rolls news from one source once in 10 seconds but every request, rolls only requests under do not disturb, sends an `info` line back after 5 seconds the pointer resting on it aside, and keeps an amber line until it is dealt with. Opening the notice center, however it is opened, takes the line away, and a line rolling out while the center shows goes at once (`./client/ui/index.ts`); the line's one button goes where the line goes, and the plugin's own buttons are drawn only in the center. In the center the keyboard works on the selected row (`./client/ui/center-selection.ts`): the first one needing the user when it opens, ↑↓ to step, a pointer that moves over a row, ⌘↩ and the number keys answering it. Each canvas and each card of the canvas shown with something unread is marked by its highest level and the newest notice's words; the canvases are marked through `ctx.canvases.registerMarks`. The notices stay in `localStorage`, each under its own key `openatelier.notices.kept/<notice key>` (`./client/kept.ts`), so a change writes only the notices it adds or changes and takes away the ones gone, a moment after the last change and at once when the window goes away; the storage is anything with `getItem`, `setItem`, `removeItem`, `key` and `length` (`NoticeStorage`). Read news goes after 7 days, at most 500 are kept with the earliest read going first, a request still waiting is not kept across a restart because its plugin posts it again, and a notice of another shape is left out and taken away. Do not disturb stays under `openatelier.notices.doNotDisturb`. The application posts its own notices through `appChannel`, grouped under 「软件和后台」 (`isFromApp`): `./client/host-notices.ts` follows `ctx.hostStatus.local` and keeps one notice per drop of the link to the backend — news while it reconnects, saying the next attempt and its seconds; asking the user after 2 minutes with 「重试」 and, in the desktop application, 「重启后台」; gone once through again, leaving a recorded 「重新连上了」. A link that never got through is the startup screen's.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Another window does not see this one's reads and clears until it starts again.
- Notices are recorded from the window's own host only.

### Dev Note

The package is private and is not published.
