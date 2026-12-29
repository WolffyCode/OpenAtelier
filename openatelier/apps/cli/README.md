# OpenAtelier CLI

`oa --help` reads the active command catalog from the local backend. `oa status` returns the connection summary. `oa agents history --json` calls `fetchAgentHistory()` without arguments and prints the native `entries` and `pageInfo`. The CLI does not start a model or select a provider.

Only declared commands can be invoked. Help lists the native method for direct commands, which currently take no command-line arguments. For object-based commands, use the fields shown in help or supply the whole object with `--input`. `--json` keeps structured errors on stderr. If a write loses its receipt, check the state before retrying.
