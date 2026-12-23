- banner:
  - navigation "Session hierarchy": Stream one TypeScript fence for
  - text: Standard mode
  - button "Session panel"
  - button "More actions"
  - button "Open right sidebar"
  - tablist:
    - tab "Chat" [selected]
    - tab "Trajectory"
  - button "More conversation views"
- text: Stream one TypeScript fence for the highlighting snapshot. {{clock}}
- button "Copy"
- button "Context injection runtime-context"
- button "Context injection skill-catalog"
- button "Context injection time-context"
- text: ts
- button "Wrap lines" [pressed]
- button "Copy"
- code: "const first: number = 1 const second = \"two\" let tail"
- status: Deep diving
- text: Deep diving for {{duration}} ···
- textbox "Message or run a task, / commands, @ files or sessions"
- button "Add files or run commands"
- 'button "Access mode, current: Workspace Write"': Workspace Write
- button "Select model, current streaming-fence-highlight-test/streaming-fence": streaming-fence-highlight-test/streaming-fence
- button "Stop generating"

---

{
  "language": "ts",
  "pre": {
    "className": "shiki one-dark-pro-flat",
    "style": "background-color: var(--dsw-alias-markdown-code-block); color: var(--dsw-code-foreground);",
    "tabIndex": "0"
  },
  "lines": [
    [
      {
        "text": "const",
        "style": "color: var(--dsw-code-purple);"
      },
      {
        "text": " first",
        "style": "color: var(--dsw-code-yellow);"
      },
      {
        "text": ": ",
        "style": "color: var(--dsw-code-foreground);"
      },
      {
        "text": "number",
        "style": "color: var(--dsw-code-yellow);"
      },
      {
        "text": " =",
        "style": "color: var(--dsw-code-cyan);"
      },
      {
        "text": " 1",
        "style": "color: var(--dsw-code-orange);"
      }
    ],
    [
      {
        "text": "const",
        "style": "color: var(--dsw-code-purple);"
      },
      {
        "text": " second",
        "style": "color: var(--dsw-code-yellow);"
      },
      {
        "text": " =",
        "style": "color: var(--dsw-code-cyan);"
      },
      {
        "text": " \"two\"",
        "style": "color: var(--dsw-code-green);"
      }
    ],
    [
      {
        "text": "let",
        "style": "color: var(--dsw-code-purple);"
      },
      {
        "text": " tail",
        "style": "color: var(--dsw-code-red);"
      }
    ]
  ]
}
