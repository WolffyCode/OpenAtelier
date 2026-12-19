# OpenAtelier desktop

OpenAtelier uses DeepSeek Harness under the MIT license and publishes its changes under the same license. The first parent of the initial integration preserves the upstream history. The other parent retains the earlier OpenAtelier snapshot. Keep upstream tags out of this repository.

The [desktop data layout](data-layout.md) describes channel isolation. The [ledger](dsh-ledger.md) records the source of the desktop icons. The packaged channels use PNG copies rendered from their corresponding ICNS files.

## Changes to the base

Maintain the [ledger](dsh-ledger.md) relative to its upstream commit. Each row records a change ID, one repository path, and a short description. A trailing slash covers deletions under that directory. List generated files separately with the ID of their source change. Deferred items document paths that still use upstream behavior.

Keep product files in `openatelier/`, `packages/oa/`, `apps/desktop/oa-icons/` and `apps/desktop-host/openatelier.patch.yml`. Commit them separately from upstream edits. For each upstream edit, start the subject with `dsh:`, include the change ID in the message and update the corresponding rows in the same commit. Use `git log --grep 0307-D6` to locate a change.

## Upstream updates

Integrate feature branches into `alpha-2.0` by fast-forward only. The ledger reserves merge commits for upstream updates.

Fetch the upstream branch without tags. Merge with `--no-ff --no-commit` on an integration branch. Resolve local edits, remove upstream automation, advance the ledger to the incoming parent and reconcile all retained rows. Stage the result and run `node openatelier/scripts/check-dsh-ledger.ts --cached`. Use the subject `dsh: 合并 DeepSeek Harness <revision> (<version>)` for the merge.

Run `node --test openatelier/scripts/check-dsh-ledger.test.ts openatelier/scripts/check-before-push.test.ts` manually for the ledger and push history fixtures. Before publishing, refresh the remote tracking branches, run `node openatelier/scripts/check-before-push.ts` and review all new commits and binary sources. The scan checks the initial snapshot, integration parents, added content and final ledger. It cannot establish whether arbitrary content is safe to publish.
