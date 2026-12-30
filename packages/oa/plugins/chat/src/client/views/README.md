# Chat content

`mountChatContent` mounts the actual conversation body in a tab. The canvas owns the frame and tab actions. The web entry owns models, their transport, and same-origin fonts. The shadow root scopes typography and controls. Each view tracks its own reading position and selection. Disposing the view releases listeners without cancelling a turn. OpenAtelier's existing embedded composer, greeting, message dimensions and licensed icon artwork are retained.

The model owns draft text, approval state, native agent identity, pending delivery and timeline. The component renders provider output through text nodes, including partial streamed Markdown. An unavailable or expired connection never resends a prompt.

Sending the first message switches to the conversation layout and running status immediately. The composer holds follow-ups in order until it knows the agent ID. A stop before creation keeps those messages as drafts and cancels the first turn as soon as the ID arrives. A failed creation restores the greeting and the composer shows the draft returned by the model. An explicit queue request appears in the transcript only when its timeline entry arrives. The window's conversation model retains file names by client message ID when a card moves off screen. The view combines those names with the images in the entry. Closing the conversation and opening it again uses the native history alone. A user message with neither text nor images then shows that it contained attachments.

The plan switch keeps keyboard focus while its value changes. Escape closes the attachment menu and returns focus to its trigger.

The shared input pairs its text with the ID allocated when editing begins. Concurrent drafts follow the last input field accepted by the canvas. Uploads belong to the input where they started. If another window replaces it, the selecting window can add a displaced file to the current draft or dismiss it. The offer stays local. Sending transfers the files into that message's own field until its receipt arrives. The next draft write omits abandoned file lists.
