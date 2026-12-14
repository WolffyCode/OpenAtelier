# Desktop data

Each packaged channel owns `~/.oa/<channel>/`. Development uses `apps/desktop/.desktop-dev/oa/` in its checkout. The packager and launcher resolve these locations with `@openatelier/identity`. `OA_DATA_ROOT` can select an absolute package root. The root marker records `formatVersion`, `channel` and `createdBy`. Startup stops on an incompatible marker before opening component data.

- `dsh/` contains the desktop profile, credentials and storage domains. OpenAtelier domain names start with `openatelier_`.
- `electron/` contains the browser profile. `logs/` holds desktop logs.
- `oa/` is reserved for versioned data shared across runtimes, including `host.json` and `contract/`. `paseo/` is reserved for the local service.

The default workspace is `default-workspace` under the channel folder in Documents. Development uses `documents/` inside the data root. The shared agent directory follows `DSH_AGENTS_HOME`. The application keeps existing directory names when display names change. A newer storage format requires a compatible reader before writing.
