# Chat content

`mountChatContent` mounts the actual conversation body in a tab. The canvas owns the frame and tab actions. The web entry owns models, their transport, and same-origin fonts. The shadow root scopes typography and controls. Each view tracks its own reading position and selection. Disposing the view releases listeners without cancelling a turn. OpenAtelier's existing embedded composer, greeting, message dimensions and licensed icon artwork are retained.

The model owns draft text, approval state, native agent identity, pending delivery and timeline. The component renders provider output through text nodes, including partial streamed Markdown. An unavailable or expired connection never resends a prompt.
