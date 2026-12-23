---
description: "Interactive shell terminals in OpenAtelier canvas tabs, and the terminal service other plugins call."
kind: "package-reference"
---

# @openatelier/component-terminal

English | [中文](README.zh.md)

## Summary

This private plugin registers the `openatelier.terminal` component kind and provides `ctx.terminal`. A terminal tab shows one interactive shell in its card. The shell runs in the Host's terminal controller, as the DSH right sidebar's terminal does. The grid, a tab's own **New terminal** and every other caller open their terminals through the same service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **Terminal** in a new card or tab. The shell starts in the user's home directory, and the keyboard is in it at once. Type, paste and scroll as in any terminal. An input method commits as it does in the DSH terminal.

Closing a tab whose process still runs asks first, as the canvas asks before closing anything unfinished. The shell process ends with its tab, and closing a card ends the processes of every terminal in it. A card keeps its tabs: reopened, each terminal tab says its terminal is closed and offers **New terminal**, which opens a shell where the tab's own was opened. After the application was restarted a tab says its terminal no longer exists, as shells do not outlive the application.

A card that leaves the drawn ring is destroyed together with the screens of its terminals. The shells go on, and their screens are attached again when the card is back. A screen that comes into view takes neither the keyboard nor the canvas's focus.

### Open a terminal from a plugin

`ctx.terminal` is the one way a terminal comes to be. The package is complete on its own: a plugin that needs a terminal calls the service and reads nothing else of this package. Its types are in `@openatelier/component-terminal/client/contract`.

```ts ignore-check
const opened = await ctx.terminal.open({ cwd: '/Users/me/project', command: 'npm run dev' })
if (opened.status === 'opened') {
  const { id } = opened
  // Follow first and read inside the listener, so that no change is missed.
  const release = ctx.terminal.subscribe(id, () => {
    const { title, cwd, isRunning } = ctx.terminal.getSnapshot(id)
    console.log(title, cwd, isRunning)
  })
  // …
  release()
  // Ends the process and closes the tab; answers `ended` or `failed`.
  await ctx.terminal.close(id)
}
```

- `cwd` is an absolute directory. Without it the shell starts in the user's home directory. A path that is not absolute is refused as `relative-directory`.
- `shell` is the path of an executable or the name of an installed shell, such as `bash`. Without it the user's login shell starts. A shell that is not installed is refused as `shell-unavailable`.
- `command` runs in the shell as soon as it starts, as if the user had typed it and pressed Enter.
- `prefill` is one line left at the shell's first prompt for the user to submit. The Host writes it only once the shell itself reads the keys, so it never answers a question of a startup file and a long line is not cut. When no prompt shows within 10 seconds it is not written, and the tab says so and offers **Copy command**. Prompts are recognized in zsh and in bash 4.4 or later; every other shell gets the copy. Together with `command`, with several lines, or with control or invisible characters it is refused as `invalid-prefill`; `ctx.terminal.canPrefill(text)` tells beforehand.
- `ctx.terminal.insertPaths(id, paths)` writes paths at the prompt an open terminal shows, after what was typed there, each quoted as one word for zsh, bash and fish, and submits nothing. It answers `inserted`, `not-at-prompt` while a program runs or when the shell tells nothing of its prompts, or `unwritable-path` for a path with a line break or another character no prompt can hold.
- `from` is the tab that asks, such as a conversation. The terminal goes where that tab's link rule for commands sends it, and `cardId` is not looked at.
- `cardId` names the card whose new tab shows the terminal; it must be on the canvas shown. Without it a new card opens beside the focused one. When the canvas takes no tab, the answer is `no-card`.
- `open` answers once the tab is placed, and the terminal may still be `starting` then. A refusal starts nothing and adds no tab; its `message` says why in the window's language, ready to be shown.
- A conversation's `openatelier.chat/terminal` link carries a terminal's identity and the key the Host keeps it under, and a terminal tab takes it.
- A snapshot tells `id`, `title`, `cwd`, `status`, `isRunning`, `exitCode` and, when the terminal cannot be used, `error`. `cwd` is the directory the terminal was opened in and does not follow `cd`.
- `subscribe` calls its listener after each change of the snapshot, not at once.

Each ability the terminal gets later arrives as a new method of the service, so that what callers use now keeps its meaning.

## Understand the implementation

`src/client/contract.ts` names the kind, the state of a terminal tab and the service. A tab's state holds the terminal's identity and the key the Host keeps it under, which is the directory it was opened in. `src/client/sessions.ts` finds each terminal in the Host's terminal model (`ctx.webTerminals`), reads snapshots off it and holds its process. `src/client/tabs.ts` starts every terminal, places its tab and keeps the terminals in step with the canvas shown: a terminal whose tab is gone, or whose card or canvas closed, is ended. `src/client/view/` draws the tab: its status line and the xterm.js screen, which came over from the DSH sidebar terminal.

The keyboard goes to a screen only when the canvas asks for the tab, or when the tab's own **New terminal** made the terminal. The canvas asks for a tab the person made, selected or revealed; a screen that is merely shown again leaves the keys where they are.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A snapshot's `cwd` stays the directory the terminal was opened in. Where the shell went since is not told; following it would be a field of its own, added without changing the present ones.
- Terminals open only in cards on this computer. A tab made in a card on another host is refused until terminals can run there.
- A conversation's "open a terminal here" would call `ctx.terminal.open` and is not wired yet. `@openatelier/dsh-open-bridge` is unchanged.
- The kind has no settings, no linkage to other components, no shortcut of its own and no Agent terminal. The DSH right sidebar's terminal package stays in the repository with its own copies of the screen files, to be removed once nothing shows it.

### Dev Note

The package is private and is not published.
