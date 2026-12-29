# Managed backend modules

One private Node process hosts one approved `backend.mjs`. The launcher supplies the approved source in memory, starts with an empty environment and uses Node permissions without filesystem, subprocess, addon, worker or inspector grants. The module has no imports. Treat the module as trusted code. Process separation and resource checks limit operational failures and are not a security boundary for hostile code.

The default export is a map of every declared API ID to its handler. A handler receives JSON input and a context with `invoke(id, input)`, `subscribe(id, input)`, `delay(ms)` and `signal.aborted`. Return a JSON value or promise for a call, and an async iterable for a subscription. An optional named `dispose` function can release resources on shutdown. Only the gateway grants access to other APIs.

Invalid registration, startup failure, a five-second call timeout or a stalled process ends that generation. Shutdown asks the module to release its resources and terminates it after 500 ms if necessary. Subscriptions and outstanding calls end with the owning process. The transport has a 1 MiB limit per message and at most 64 concurrent operations per child.
