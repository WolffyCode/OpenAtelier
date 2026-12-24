---
description: "The About page of the OpenAtelier settings: the version, updates and the works used."
kind: "package-reference"
---

# @openatelier/settings-about

English | [中文](README.zh.md)

## Summary

This private browser plugin fills the About page of the settings and the page under it. It shows the version, checks for a newer one, downloads it and restarts into it, and lists the works this product contains with their licenses.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The page needs no configuration. In the desktop application it follows the updater of the main process through `dshDesktop.updates`; in a browser it says that the page updates with its host, and offers to reload once the host runs another build. The gear and the About row carry a dot while a version can be downloaded or is ready.

A restart first names what it stops, as [`@openatelier/settings-host`](../settings-host/README.md) tells it: the conversations at work and the terminals this window knows. With nothing to stop it restarts at once. The application checks again before it restarts; when it finds work that the user has not agreed to stop, nothing happens and the page asks again.

After changing `packages/oa/NOTICE`, a license file, the product version or an application icon, run `npx tsx openatelier/scripts/build-about-page.ts`. A test fails while the generated files differ.

<a id="understand-the-implementation"></a>
## Understand the implementation

`update-state.ts` turns the updater's state into the one thing the page says. `UpdateModel` holds that state, what the user can do and the question. Opening the page asks the feed, because the updater keeps a failed automatic check to itself and its idle state does not mean that this version is the latest.

<a id="model-experience"></a>
## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- No package of this line has been published, and unsigned packages carry no feed, so they say that they take no updates.
- An interrupted download starts from the beginning.
- The question does not name plugins that the new version disables: plugins do not declare which versions they support.
- Background work without a conversation is mentioned without a name. Terminals on canvases not shown since the window opened are not listed.
- A browser names builds by their commit, as the host does not publish the product version.
- The list holds the works the NOTICE names, not every npm package.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
