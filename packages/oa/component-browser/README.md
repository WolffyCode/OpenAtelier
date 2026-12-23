---
description: "Web browser tabs for OpenAtelier canvas tabs, with the ctx.browser service."
kind: "package-reference"
---

# @openatelier/component-browser

English | [中文](README.zh.md)

## Summary

Each browser tab shows a web page under DSH's browser toolbar. The package also provides `ctx.browser`, the standard API a browser tab is opened and driven through.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **Browser** in a new card or tab for a blank browser, then type an address and press Enter. Back, Forward and Reload move through the page's history. The shield button lifts or restores the iframe sandbox, with a warning while it is lifted. The last button opens the address in the system browser.

A page that does not load leaves a page of the tab's own in its place, which says why and offers **Try again**. In the desktop app a site whose certificate the system does not trust is refused; the tab says what is wrong with the certificate and offers **Go back** and **Open anyway**. **Open anyway** accepts that one certificate for that host and port, also after a restart. Another certificate there is refused again, and so is any other site. A page cannot accept anything, and `ctx.browser` has no method for it.

Another plugin uses the browser through its service. Declare it with `inject: ['browser']` and take the types from the contract:

```ts client
import type { Context } from '@deepseek-ai/cordis'
import type { CardId } from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/component-browser/client/contract'

export const inject = ['browser']

/** Open a browser tab beside a card, or answer why nothing opened. */
export async function openBeside(ctx: Context, near: CardId, url: string): Promise<string> {
  const opened = await ctx.browser.open({ url, near })
  if (opened.status === 'opened') return opened.tabId
  return opened.reason.kind
}
```

| Method | What it does |
|---|---|
| `open({ url?, cardId?, near?, userInitiated? })` | Opens a tab: blank without `url`, at that address with it. It joins the open card `cardId`, or opens a new card, beside `near` when given. Resolves to the tab and its card, or to why nothing opened: the address broke the HTTP(S) rule, or the canvas did not add the tab. |
| `navigate(tabId, url)` | Has the tab show the address. |
| `goBack(tabId)`, `goForward(tabId)` | Move the tab through its history. |
| `reload(tabId)` | Loads the address again. |
| `getSnapshot(tabId)` | The tab's address, title, whether it loads, whether it can go back or forward, whether its page is shown, and its last load error. |
| `subscribe(tabId, listener)` | Calls `listener` after each change of that snapshot. |

Every method except `open` answers `done`, or `rejected` with the reason: `missing-tab` when no browser tab of that id is on the canvas shown, `unavailable` when there is nothing to go back or forward to, when a blank tab is asked to reload, or the rule that refused the address. An address is refused outside HTTP and HTTPS, with a user name or password, or when it is the application itself.

A command sent to a tab whose page is not shown at the time is not lost: the tab keeps it and carries it out once its page is back.

## Understand the implementation

`src/contract.ts` is the public contract, published as `./client/contract` because `ctx.browser` lives in the browser only: the kind, the value types a caller meets, and `ctx.browser` with its `Context` declaration. `src/client/sessions.ts` is the model. One session belongs to each tab and lives longer than the tab's body: it keeps the tab's navigation record in the canvas state, answers the commands and publishes the tab's snapshot. `src/client/service.ts` makes `ctx.browser` on top of the sessions. `src/client/kernel/` is the browser kernel carried over from DSH's `ui-sidebar-browser`: the address rule, the history, and the iframe and desktop carriers. `src/client/view/` is the tab body, which subscribes to the session and sends it the same commands.

A page lives only while a body shows it. When a page attaches it carries out what was asked of the tab meanwhile: a request no load answered yet, which is how a tab opened at an address loads it at once, or the address this window showed earlier in the run. A record read back from disk offers **Restore page** instead and loads nothing by itself, as DSH's browser did.

**Browser** in a grid and `open()` with no address begin the same blank tab: both take their record from one place.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Chat wiring and page annotation are not there yet. Both arrive as new methods of `ctx.browser`; for chat, `@openatelier/dsh-open-bridge` calls `open({ url })`.
- A tab whose request no load answered when the application quit loads that address at the next start. Other tabs wait for **Restore page**.
- In the desktop app, what sites remember of a canvas's browser tabs is kept for the run only. Nothing of it is written to disk.
- An accepted certificate cannot be taken back in the application. Its record is `desktop/browser-certificates.json` under the application's data.
- Two windows showing one canvas each show their own page of a tab. The second offers **Restore page** for a tab the first loaded.
- DSH's `ui-sidebar-browser` package is still in the tree, disabled. Its kernel is a second copy of this package's until that package is removed.

### Dev Note

The package is private and is not published.
