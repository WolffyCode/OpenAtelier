# OpenAtelier browser controls

The shell installs the dark theme and popup stylesheet once per document. Callers own shortcut registrations and release them on disposal. Dialog cancellation is never affirmative. Labels are text, including when they originate in a workspace. Only static SVG geometry from the V2 brand table can be selected by name. See NOTICE for icon and color sources.

## Settings controls

Install `settingsStyle` alongside `theme` and `popupStyle`. Build a `settingSelect`, `settingNumber` or `settingSwitch` with `value` and `onChange`, then pass it as `control` to `settingRow({ label, description, control, defaultValue })`. Append `row.element` to the group. The field updates immediately on user edits; `control.setValue(value)` reflects a model update without firing `onChange`. Call `row.dispose()` before removing the row to dismiss an open menu. Number edits commit on Enter or blur and cancel on Escape. The optional `step` defaults to one.

`tests/settings.browser.ts` exports `mount()` for visual inspection and `verify()` for browser assertions. Bundle it as a browser entry and invoke `verify()` on an empty 890 × 456 page. The package's Node tests cover placement and numeric editing without browser dependencies.
