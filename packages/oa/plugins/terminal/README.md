# Terminal screen

Mount `TerminalScreen` in a sized element. Send a serialized screen with its original columns and rows, then append output in order. Large blocks feed one slice at a time from the preceding xterm callback so the writer retains its own frame budget. Local measurements are proposals only. Apply host sizes with `size` in the same order as writes. A true write result means `processed`: parsing and a frame opportunity, not visibility. A program may hold rendering until a later block. Dispose the screen when it leaves the visible surface.

Run `pnpm build`, `pnpm typecheck` and `pnpm test` from this package. The browser tests use cached headless Chromium, the web server's own static headers, Monaco and macOS Metal. Set `TERMINAL_SYMBOLS` to a local Symbols Nerd Font Mono file if the face is not installed. Set `TERMINAL_SCREENSHOTS` to retain PNGs. The replay data contains a shell, a development server and one interactive session split at three successive frames.
