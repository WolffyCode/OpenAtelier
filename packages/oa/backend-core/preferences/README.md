# Last choices

`openPreferences(root)` owns `preferences.json` under the exclusive data-root lease. The file stays absent until something is chosen. It uses the same [edit records](../records/README.md) as the canvas, so windows share it and a replayed batch counts once.

## Conversations

`backend` serves `methods.readPreferences` and `methods.editPreferences`. The record has the format and the merge rules of the Paseo App: the provider used last, and for each provider its model, mode, option values and one thinking level per model. `{ provider, updates }` changes only what it names and makes that provider the last one used. A null mode or option is forgotten. `{ directory }` puts a folder first among the ten recent ones. The page applies the same `applyPreferences` before the receipt arrives.

## Terminal folders

The directory feed filters missing paths without writing. A confirmed shell opening moves its initial directory to the front, prunes missing paths and keeps at most ten distinct entries. An inconclusive filesystem check preserves the existing entry. These folders are not part of what conversations read.
