---
description: "Settings panel of OpenAtelier over the canvas."
kind: "package-reference"
---

# @openatelier/settings

English | [中文](README.zh.md)

## Summary

This private browser plugin lists the pages of the settings in a panel over the canvas. Each page is filled by the plugin that owns what it sets.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.settingsPanel`; import its types and page ids from `./client/contract`. Inject `settingsPanel` and call `open(SETTINGS_PAGES.models)` to show a page. The gear on the bars and the `settings.open` command resume the last page in this window, starting with General. The service, command and gear require `settings/describe` access.

To fill a built-in page, register the slot `oa.settings.page` with the page's id as `key`. To add a page, also list it:

```ts ignore-check
export const inject = ['slots', 'settingsPanel']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.settingsPanel.registerPage({
    id: 'example.browser', group: 'components', look: { icon: 'g-globe' }, label: () => t('settings.title'),
  }), 'browser: settings page')
  ctx.slots.inject('oa.settings.page', () => ctx.slots.register({ name: 'oa.settings.page', key: 'example.browser' }, BrowserSettings))
}
```

- A page belongs to a `group`, or to a `parent` page right under a group. Pages of plugins go into `components`.
- Build the component from the parts in `./client/parts`; their look is in their stylesheet only. `SettingsGroup` is a card of `SettingsRow`s, with a title only where the cards alone do not tell the rows apart. `SettingsHeading` stands over anything that is not such a card, `SettingsSearch` finds in a long list, `SettingsDone` says what was just done, and `SettingsUndo` takes it back.
- A row's `columns` sets the width of its end: `control` for one control, `wide` for a link or a sentence with a button, `own` for whatever stands there. A row of its own width keeps its height when a `note` comes or goes. `onOpen` makes the whole row lead to the next page, and `restore` offers the default while the setting differs from it. `picture` stands before the name.
- At the end of a row stand `SettingsSelect`, `SettingsSwitch`, `SettingsNumber`, `SettingsButton` or, for a value that is only read, `SettingsValue`. `SettingsTextButton` is for words within a line, `SettingsLink` for a page of the web.
- A row's `anchor` lets `open(pageId, anchor)` scroll to it and light it up once. `describeRows(pageId, rows)` tells the search which rows a page has; a page found by a row opens on it.
- A component that follows the appearance settings draws its rows with the Factory `oa.settings.inherited`: `renderFactorySlot('oa.settings.inherited', { id, rows: [{ item: 'codeFontSize', name }] })`. Following, a value of its own, following again, a failed save and a lost connection are all in it; `id` is the one registered at `ctx.appearance`. The Factory `oa.settings.font` is a row that picks a font.
- `SettingsNotice` stands over the cards, `SettingsFailure` under the card that was not saved, and `SettingsQuestion` asks over the whole panel, with a third answer that gives something up where there is one.
- A page that fills something in puts `SettingsField`s in `SettingsFields`, and draws the line that saves it with `SettingsFoot` in the panel's foot.
- The component receives `hostId`, the host whose settings are shown, and `close`.
- The slot `oa.settings.host` stands at the end of the row that heads the `host` group and says which host is shown. Its `showHost(hostId)` turns the panel to another one for as long as the window is open. `@openatelier/settings-host` fills it.
- `opensFirstChild` marks a page with nothing of its own. `isUnlisted` keeps a page under another one out of the tree; the page over it leads to it with `open`, and the search finds it.
- A page's `look` is an icon of the table, or `{ plugin }` for the icon and color that plugin declared.
- `markPage(pageId, label, count)` puts a dot on the page and on the gear while something new waits there; with a `count` the page shows the number, red for what went wrong.
- `SettingsTabs` switches between a few sides, also within a card (`isSmall`). `SettingsNotice` with a `percent` tells of something that is being done.
- `isOpen` tells a page that keeps something only for as long as the settings are open when to forget it.
- A page that lists things to get builds on `SettingsBar`, `SettingsChips`, `SettingsFinder`, `SettingsTile` and the buttons for its cards; `SettingsDialog` is the box over the settings, and `useListLimit` with `SettingsListEnd` draws a long list as it is scrolled.
- `isTab` marks a page that its parent draws as one of its tabs, so the way at the top ends at the parent.
- `hold(ask)` keeps the page shown until the returned function is called: whoever wants to leave it calls `ask` with what leaves, so that a changed form can ask first.
- `oa.settings.extra`, keyed by page, takes the cards another plugin adds under the page's own; `describeRows` for the same page has the search find them.
- `oa.settings.foot`, keyed by page, is a line under the page that does not scroll with it.

## Understand the implementation

`SettingsModel` holds the pages, the page shown, the folded rows and the search, and publishes one view that the panel draws. The built-in pages are registered like those of plugins (`pages.ts`). A page nobody fills is blank. Folded rows are kept in this browser's storage.

Once the session list is ready, the package presents `settings.onboarding` steps in order when the command target is absent or blank; settings that are open already are left open, and the steps begin once they are closed. Steps control their own visibility and completion, and name a page to open by its DSH section id.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Every built-in page but General, Notifications, Canvas design, Appearance, Shortcuts, About, Overview and Models & CLI, which `@openatelier/settings-general`, `@openatelier/notices`, `@openatelier/canvas`, `@openatelier/settings-appearance`, `@openatelier/settings-shortcuts`, `@openatelier/settings-about`, `@openatelier/settings-host` and `@openatelier/settings-models` fill, and the pages of `@openatelier/plugin-market` and `@openatelier/agent-market`, is still blank; Chat and Terminal have only the rows that follow Appearance. The editors registered in `settings.section` stay loaded and have no entry until their page takes them over.
- The fonts of this computer are listed by Chromium's Local Font Access. A browser asks its user first, and refuses on an address that is neither `https` nor this computer; names can still be written.
- In a window narrower than 900 px the tree keeps only the icons of pages, so a page under another one needs a wider window.
- The page and the host shown last only for the current access grant and plugin lifetime.

### Dev Note

The package is private and is not published.
