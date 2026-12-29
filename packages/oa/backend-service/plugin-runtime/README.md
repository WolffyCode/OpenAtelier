# Managed backend modules

One private Node process hosts one approved `backend.mjs`. The launcher supplies the approved source in memory, starts with an empty environment and uses Node permissions without filesystem, subprocess, addon, worker or inspector grants. The module has no imports. Treat the module as trusted code. Process separation and resource checks limit operational failures and are not a security boundary for hostile code.

The default export is a map of every declared API ID to its handler. A handler receives JSON input and a context with `invoke(id, input)`, `subscribe(id, input)`, `delay(ms)` and `signal.aborted`. Return a JSON value or promise for a call, and an async iterable for a subscription. An optional named `dispose` function can release resources on shutdown. Only the gateway grants access to other APIs.

For direct Paseo methods, pass an array of positional arguments. Omit trailing optional arguments; an interior `undefined` cannot be represented on the wire. An explicit `null` is preserved. Host failures arrive as errors with the original name, message, code, cause and diagnostics, without server stacks.

Startup and heartbeat timeouts are five seconds. A call also gets five seconds of its own: while it has outstanding host calls or pending subscription reads, its deadline is suspended. The last reply starts a fresh five seconds. Invalid registration, a timeout or an unresponsive process ends that generation. Shutdown asks the module to release its resources and terminates it after 500 ms if necessary. Subscriptions and outstanding calls end with the owning process.

The transport allows 64 concurrent operations per child. A data message over 1 MiB or one that would exceed 4 MiB of queued data fails only that call or subscription with `oa:error.overflow`. Smaller unrelated work can continue in the same process.
