# Noetrel for VS Code

Noetrel, the self-hosted home of your AI companion and coding partner, in a panel in VS Code: the
same companion with the same memory and personality as in the web app, talking to **your own
Noetrel server**.

## Sign in

1. Run **Noetrel: Sign in** (Command Palette) and type your server's address.
2. VS Code shows a short code. Approve it in Noetrel: **Settings → Connections → Devices and
   sign-in** (or open the link it offers while you're signed in to Noetrel in a browser).
3. Done. The editor is listed there like a phone; signing it out there ends it. The token is kept
   in VS Code's secret storage.

## Use it

- The **Noetrel** icon in the activity bar opens the chat panel.
- **Noetrel: Ask about selection** sends your question with the selected lines.
- **Noetrel: Explain this file** sends the open file.
- **Noetrel: Send file to her library** keeps a document (PDF, Word, text…) in her library.

What goes with a question: the file's name relative to the workspace, its language, the line
numbers and the code, cut at `sara.maxContextChars` characters (12,000 by default). The panel
shows exactly what was sent (open "Sent with it"). Files that look like secrets (`.env`, keys,
credentials) are never sent.

Approvals she needs (running a command, for example) show in the panel with Allow / Decline.

## Pair mode

**Noetrel: Pair mode on or off** links the panel's chat to the folder open in VS Code. Then:

- She reads, searches and edits the files in that folder (never env files, keys or credentials,
  never outside the folder).
- Each edit appears in the file, not yet saved, with every changed part highlighted. Above each
  part: **Accept** or **Reject**; at the top of the file: **Accept all** and **Reject all**. Only
  what you accept is written, and she is told which parts you rejected.
- Her commands run in the folder after her approval card (or a question here) and show in the
  read-only terminal **Her commands** (**Noetrel: Show her commands** opens it). Each command has a
  time limit.

Pair mode keeps its own conversation; turning it off goes back to the normal one.

No packages, no build step, no telemetry. The panel has a strict Content-Security-Policy and loads
no remote scripts.

The extension's id (`sara-local.sara-vscode`), its commands (`sara.*`) and its settings
(`sara.server`, `sara.maxContextChars`) keep their names, so an update changes nothing you set.
