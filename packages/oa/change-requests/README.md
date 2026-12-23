---
description: "OpenAtelier pull requests and merge requests in conversations."
kind: "package-reference"
---

# @openatelier/change-requests

English | [中文](README.zh.md)

## Summary

The Host tells how the change requests in conversations stand and, once the user confirmed it, merges them or reruns their failed checks.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The deployment mounts [`forge`](../../experimental/forge/README.md) with its GitHub and GitLab providers, which run `gh` and `glab` with the sign-ins of this machine. None of their interface is needed.

Clients mount `@openatelier/change-requests/remote` and call `ctx.oaChangeRequests` with the address of the change request's page.

| Method | Result |
|---|---|
| `follow(url)` | How the change request stands, then every change |
| `merge(url, method, headSha)` | Merges it while its last commit is still `headSha`, which the code host checks in the same step |
| `rerunFailedChecks(url, headSha)` | Runs all failed checks of that commit again |
| `remarks(url, headSha)` | What reviewers said about lines and nobody resolved yet |

When nothing can be read, `follow` and `remarks` say why: `tool-missing` without `gh` or `glab`, `unauthenticated` without a sign-in, `unserved` for a host neither serves, and otherwise the code of the failure. Reading goes on, so the next frame comes once it works again. A merge or rerun without an answer is `unknown`: it may have happened, and the next frame tells.

<a id="understand-the-implementation"></a>
## Understand the implementation

No method names a Session, so the [API gateway](../../api/remote-access/README.md) refuses everybody but the owner unless a policy grants the method. Titles, names and remarks are written by others and are not trusted; the reader draws them as text.

`ctx.forge` polls each change request once however many readers it has, more often while checks run. An address that nobody serves is looked up again when a provider changes, since the hosts `glab` is signed in to are known only a while after the start.

<a id="model-experience"></a>
## Model Experience

None, as the package serves the interface and adds no model input.

#### KV Cache effect

No direct effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The code hosts' status does not name the files that conflict, how long checks usually take, whether the branch is deleted after the merge, or the number of changed files.
- Failed checks are rerun together. `forge` has no rerun of a single one.

<a id="dev-note"></a>
### Dev Note

The tests run a stand-in for `gh`. They never reach a code host.
