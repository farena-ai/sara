# Sync your to-dos with Todoist, Notion, Obsidian and Linear

Your to-dos in the Planner can stay in step with the list you already use, both ways. Each service is
tied to one Planner project (by default a project with the service's name): items from the service come
into that project, and new to-dos you add to that project go to the service. To-dos in your other
projects stay in Noetrel only.

Where: **Settings → Connections → Apps and services → Todoist / Notion / Obsidian / Linear**. Each page
has numbered setup steps.

| Service | What you give it | What syncs |
|---|---|---|
| Todoist | Your API token (Todoist → Settings → Integrations → Developer) | Every open task in your account: title, description, due date or time, priority (p1/p2 = high), done |
| Notion | An internal integration's secret and the link of a database shared with it | The database's pages: the title column, the first checkbox (or status) column for done, a date column for the due date, a text column called Notes if there is one |
| Obsidian | The full path of your vault folder (on the computer Noetrel runs on) and a note for new to-dos | Every `- [ ]` / `- [x]` line in your notes, with the Tasks plugin's due date (📅) and priority (⏫ 🔼 🔽) |
| Linear | A personal API key and the team new issues go to | Open issues assigned to you: title, description, due date, priority (urgent/high = high, low = low), done (a completed state) |

## How it works

1. Paste the key (or the vault folder) and press **Check and save**. Noetrel checks it with the
   service; nothing is written there. Keys are kept encrypted in the vault and never shown again.
2. Press **Show what would change**: what would come in, go out, and which to-dos pair up because
   they have the same title. Nothing is written anywhere yet.
3. Press **OK, start syncing**. From then on it syncs every 10 minutes (5, 10, 30 or 60, your choice)
   and when you press **Sync now**.

In chat you can ask her to sync or stop ("sync my Todoist", "stop syncing Notion"). The first sync of a
service shows the same preview on an approval card and waits for your Allow.

- **Both sides changed** since the last sync: the newest change wins. The other version is kept in
  the to-do's history (open the card on the Board: "Todoist synced it: kept the other version: …").
- **Deleted on one side**: the other side keeps it; that pair is just no longer linked.
- Items that were already done in the service before the first sync are not brought in.
- **Stop syncing** leaves both sides exactly as they are. Starting again shows a preview first.
- **Forget this connection** removes the key and the pairs; both sides still stay as they are.
- Obsidian: each line she syncs gets a small tag at the end (`^nt-4f2a9c01`, a block id that Obsidian
  hides in reading view), so she finds it again when you move or edit it.
- Changing the Notion database, the Obsidian vault or the Linear team starts over with a new preview.

Only the owner can set this up; household members don't see these pages. Nothing runs on its own until
you have pressed OK.
