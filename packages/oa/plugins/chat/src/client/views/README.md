# Standalone chat view

`mountChatPage(root, actions)` mounts an empty host. Its New action asks the entry to create and connect one model. Call `show(model)` to display it and `show(null)` to return to the empty host. Replacing a view removes its subscription. The entry disposes the released model and owns the shared connection. Closing a card never cancels a running turn.

The host provides same-origin /fonts/inter-latin-wght-normal.woff2 and /fonts/jetbrains-mono-latin-wght-normal.woff2 from fonts/. Deliver their license notices with the assets. The open shadow root scopes the single-tab frame and input styles. The frame uses OpenAtelier's card frame, title tab, status light, embedded composer and icon artwork. The message dimensions follow UserMessageBubble, AssistantMarkdown and CodeBlock. No canvas, session adapter or plugin loader is required.

Only draft conversations select a provider. Delivery, approval, cancellation and reconnection use model commands. Controls outside this step retain their positions and stay disabled. Text and code use text nodes, including incomplete streamed Markdown. The view keeps stable timeline rows and follows new content only at the end.
