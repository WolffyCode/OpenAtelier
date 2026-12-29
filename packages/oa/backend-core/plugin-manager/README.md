# Local plugin management

Place an unpacked package in `plugins/<slug>/` under the application's private data directory. Its UTF-8 `manifest.json` must name `oa:user.<slug>`. A declared frontend or backend must be a single `frontend.mjs` or `backend.mjs` file. Avoid symlinks, shared writable directories and linked files. Never grant a package you do not trust. A frontend executes in the same page as your workspace.

List sources with `oa plugins list --json`. Review the manifest, both modules and requested permissions. The lowercase SHA-256 digest covers the UTF-8 JSON serialization of the array of original manifest text, backend text and frontend text, with null for each absent module. The install request supplies the exact ID, digest and approved permission list. It stores an approved copy disabled. Enable it separately. Replacing staging files cannot change an installed module. To replace an approved copy, uninstall, review the new digest, install and enable it.

The host must pass its active capability declarations to `createPluginManager`. These declarations determine the public permissions and APIs a user plugin can request. An unknown permission or API remains visible in the installation catalog with its identifier and blocks installation. Neither `oa:app.manage` nor `oa:plugins.manage` is available to user plugins.

The private registry keeps the approved bytes, permissions, enablement, priorities and preferred implementations. Removing a plugin revokes its installed copy and choices. A remaining staging directory can be discovered again without authorization. Only the assembly can designate public and official providers. The public provider cannot be disabled. An official provider can be disabled and restored, but cannot be uninstalled. A missing dependency prevents activation. Disabling a dependency stops dependent plugins and requires explicit reactivation. An invalid registry leaves the public services available and blocks further changes.

Each source descriptor has a 32 KiB limit, each module 256 KiB, and one registry holds at most 32 installed user plugins. Authorization belongs to the local owner. Treat the private directory as sensitive even when the application is stopped.

A trusted settings request includes the catalog revision viewed by the user. The manager checks this revision inside the serialized update. A concurrent CLI or window change therefore requires review of a fresh snapshot. Content changed in the staging directory must also pass the approved byte digest and complete grant list.

A local file selection uses the same digest as a staged package. Inspection accepts just the original UTF-8 manifest and the optional modules it names. It checks the byte limits and permissions without storing the package or starting code. Committing requires the same file set, package ID, digest, grants and catalog revision. The disabled installed copy is independent of subsequent edits to the original files.

Settings reports an unreadable staging directory separately from a damaged registry. Discovery failure hides staged candidates until refresh. Installed and official plugins, file selection and change receipts remain available. A damaged registry takes precedence and blocks inspection and writes until the registry is repaired and the service restarts.
