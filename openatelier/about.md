# OpenAtelier desktop

OpenAtelier uses DeepSeek Harness under the MIT license and publishes its changes under the same license. The first parent of the initial integration preserves the upstream history. The other parent retains the earlier OpenAtelier snapshot. Keep upstream tags out of this repository.

The [desktop data layout](data-layout.md) describes channel isolation. The [ledger](dsh-ledger.md) records the source of the desktop icons. The packaged channels use PNG copies rendered from their corresponding ICNS files.

## Changes to the base

Maintain the [ledger](dsh-ledger.md) relative to its upstream commit. Each row records a change ID, one repository path, and a short description. A trailing slash covers deletions under that directory. List generated files separately with the ID of their source change. Deferred items document paths that still use upstream behavior.

Keep product files in `openatelier/`, `packages/oa/`, `apps/desktop/oa-icons/` and `apps/desktop-host/openatelier.patch.yml`. Commit them separately from upstream edits. For each upstream edit, start the subject with `dsh:`, include the change ID in the message and update the corresponding rows in the same commit. Use `git log --grep 0307-D6` to locate a change.

## Upstream updates

Integrate feature branches into `alpha-2.0` by fast-forward only. A feature branch that has to catch up merges a pinned `alpha-2.0` commit, never the branch name; the ledger check verifies the merged line commit by commit. Every other merge commit is an upstream update.

Fetch the upstream branch without tags. Merge with `--no-ff --no-commit` on an integration branch. Resolve local edits, remove upstream automation, advance the ledger to the incoming parent and reconcile all retained rows. Stage the result and run `node openatelier/scripts/check-dsh-ledger.ts --cached`. Use the subject `dsh: 合并 DeepSeek Harness <revision> (<version>)` for the merge.

Run `node --test openatelier/scripts/check-dsh-ledger.test.ts openatelier/scripts/check-before-push.test.ts` manually for the ledger and push history fixtures. `node openatelier/scripts/check-dsh-resolutions.ts <alpha> <reviewed>` compares the working lock with the integrated `alpha-2.0` commit and reports every difference; the script pins both commits for `check-before-push.ts`, so after merging `alpha-2.0` again, move its `resolutionBaseline` to that commit and to a reviewed commit from before the merge. Before publishing, refresh the remote tracking branches, run `node openatelier/scripts/check-before-push.ts` and review all new commits and binary sources. The scan checks the initial snapshot, integration parents, added content, final ledger and lock resolutions. It cannot establish whether arbitrary content is safe to publish.

## Backend checks before publishing

Run `node openatelier/scripts/check-before-push.ts` from the checkout with workspace dependencies installed. It checks the working sources, the public methods of the installed client against the interface table and omissions, the generated daemon configuration, the web and desktop plugin selections, and the forwarding and CLI ownership suites. The publication checks still use committed objects. Run `node --test openatelier/scripts/check-backend.test.ts` to exercise the rejection cases without starting the application.

Only `backend` and `oa-cli` load the official packages. `backend-contract` uses type-only imports and exports in production. Its three comparisons against the official schemas and the desktop package checks run outside the application. The client connects through `@openatelier/backend/remote`, not backend internals. Existing violations are limited by file, kind, target and count in the reviewed tree. The old runtime and supplier plugin expire with their deployment entry (cut 1). Disable `agent-loop` when the old blank-session path goes away (cut 4). Remove `oaBorrowedKernel`, the remaining legacy imports and multi-kernel identifiers with the old conversation directory (cut 7).
