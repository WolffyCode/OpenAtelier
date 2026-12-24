---
description: "Display the OpenAtelier desktop name and localize product copy."
kind: "package-reference"
---

# @openatelier/ui-brand

English | [中文](README.zh.md)

## Summary

This private browser plugin replaces the blank conversation artwork. It registers the desktop copy rules with the locale service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Set `DSH_CLIENT_PRODUCT_NAME` at build time. The desktop profile loads this plugin and disables the official artwork. Both local and official builds use the same slots.

Draw interface icons with `Icon` from `@openatelier/ui-brand/client/icons`: `<Icon name='general/pin' />` takes an icon's S8 name, an optional `size` (its own grid when left out) and a `label` when nothing beside it says what it does. Every package draws from this one table; add a missing icon here rather than keeping a copy. A name that comes from a plugin goes through `iconNamed(name)`, which gives `status/warning` for a name the table lacks, so one bad name never breaks what draws it. A menu row draws a table icon by name with `namedMenuIcon('<name>')`, the context-menu icon `{ key: NAMED_MENU_ICON, value: '<name>' }`; its renderer `NamedMenuIcon` is registered once, by the shell, for every menu.

The parts of 2.0 that keep OpenAtelier 1's look (the composer, the conversation tree) draw v1's icons from the same table: `lucide/<lucide name>` for the Lucide icons v1 used, `folders`, with which a file tree changes its directory, and those of the file picker; they keep v1's 1.25 screen-pixel line at any size and 1.5 from 20 px up, and `cli/claude`, `cli/codex` for v1's CLI marks, `cli/deepseek` for DSH's own whale; any other CLI takes `lucide/bot`. They draw v1's colors from `V1_TOKENS_CLASS` in `@openatelier/ui-brand/client/v1-tokens`: put the class on the root of what is drawn as v1, and its rules use only the `--v-*` names it defines, v1's sizes and type with the shell's colors. A card's header and tabs are drawn from the same module, for the canvas's cards and for the bar editor's preview of them: under `V1_METRICS_CLASS`, put `CARD_HEAD_CLASS` on the header, `CARD_TAB_CLASS` on each tab and `SHOWN_CARD_TAB_CLASS` on the shown one, which is blue under an ancestor with `data-focused`. Draw them all from here rather than keeping a copy.

A plugin declares its icon once, under its package name: `declarePluginIcon(ctx, '@example/notes', { glyph: 'g-note', color: 'apricot' })` from `@openatelier/ui-brand/client/plugin-icons`. The canvas, the bars, the settings and the plugin pages read it from `ctx.pluginIcons`, and `PluginTile` draws it on its plate.

Name colors from the palette in `@openatelier/ui-brand/client/palette`: `PALETTE_NAMES` lists its ten hues (`sky`, `lime` and `apricot` with their shades, `orchid`, `paper`, `graphite`), and `paletteVar(name)` gives the CSS value to draw with; a name outside the palette draws in graphite. The shell's theme defines each hue under the variable `paletteToken(name)` names. A canvas takes one of nine other colors, openIdea's project colors: `PROJECT_COLOR_NAMES` lists them in the order a new canvas takes them (`purple` first), and `projectColorOf` reads a stored string as a `ProjectColorName`, defaulting to purple for an unknown value. Pass the name to components and call `projectColorVar(name)` when drawing it.

The whole application draws files and folders from one set of icons, Material unless another is chosen; everything that draws a `FileTypeIcon` follows it. A plugin adds a set through `ctx.fileIcons`, whose types are in `@openatelier/ui-brand/client/file-icons`:

```ts ignore-check
export const inject = ['fileIcons']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.fileIcons.register({
    id: 'plain', label: 'Plain',
    file: 'any', folder: 'shut', folderOpen: 'open',
    fileNames: { 'package.json': 'pack' },
    fileExtensions: { 'ts': 'code', 'test.ts': 'test' },
    folderNames: { src: 'source' },
    icons: { any: '<svg …/>', shut: '<svg …/>', open: '<svg …/>', pack: '<svg …/>', code: '<svg …/>', test: '<svg …/>', source: '<svg …/>' },
  }), 'plain file icons')
}
```

- Names in the tables are lower case and match whatever the case on disk. A file takes the icon of its whole name, then of its longest listed extension, then `file`. A folder takes the icon of its name, then `folder` or `folderOpen`; `folderNamesOpen` gives an open one another icon. A name may have the folder it is in before it, as in `.github/workflows`, which goes before the name alone.
- `icons` holds SVG sources. They are drawn as images, so scripts in them never run.
- `register` returns the release. Releasing the set in force brings Material back at once; the user's choice is kept and holds again when the plugin is back. An `id` that is there already throws `OA_FILE_ICON_THEME_EXISTS`.
- **File icons** appears in the display group of the general settings and in the file tree's menu only while there are two sets or more.

`openatelier/scripts/build-material-icons.ts` generates Material's tables from the `material-icon-theme` package, with a few extensions added that the package leaves to VS Code's languages, such as systemd's `service`. They are a chunk of their own, fetched with the first icon drawn. Icons are blank until it is there, and those of `FileTypeIcon` are drawn when it cannot be fetched.

Draw a canvas's color square with `CanvasSquare` from `@openatelier/ui-brand/client/canvas-square`: `<CanvasSquare color={canvas.color} size='button' />` draws the canvas color as a diagonal gradient with the default canvas icon in white, at 16 (`chip`, a chooser's group head), 20 (`button`, the canvas button), 22 (`naming`, the naming card, fading to the color pointed at) or 24 (`row`, a canvas menu row). It is the one drawing of it; draw it from here rather than keeping a copy.

Draw what scrolls with the thin scrollbar from `@openatelier/ui-brand/client/quiet-scroll`: put `QUIET_SCROLL_CLASS` on a root, which may scroll itself or hold the scrollers, and `followScrolling` as its ref (a ref callback; `useEffect(() => followScrolling(element), [])` with a ref object). A thumb is 4 px wide in a 10 px gutter and shows only while its scroller scrolls or the pointer is over that scroller, in the elevated pair: `followScrolling` marks the scroller under the pointer, so crossing a root's edge restyles that one element, not what is under the root; the surface still rebinds `--dsh-scrollbar-thumb` for its elevation as ui-theme asks. `FADING_ENDS_CLASS` makes a list fade out over 16 px at whichever end has more of it out of sight. The canvas's cards and menus, the settings, the notices, the shell's choosers and the search panel all draw it from here; draw it from here rather than keeping a copy.

## Understand the implementation

The Host entry loads no services. The browser fills the conversation mark and a frame that passes through its children. Disposing the plugin removes the rules and both occupants.

## Model Experience

None, as the plugin only changes browser copy and artwork.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The preview notice has English and Chinese copy. Other languages use the ordinary product name substitution.

### Dev Note

Run `pnpm run gen-client-catalog` after changing slots.
