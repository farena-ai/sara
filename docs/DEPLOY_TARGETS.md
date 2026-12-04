# Deploy targets

Open a project's **Shipping** page, card **Deploy**. A target is a named place to ship the project to.
Every deploy and every rollback waits for your OK on a card, and every target shows a plain cost note.

## Kinds

| Kind | Where | Cost note |
| --- | --- | --- |
| Own server: my commands | One of your servers over SSH, your commands in order | Free: your own server |
| Own server: a systemd service | Pulls the branch, builds, restarts the service | Free: your own server |
| Own server: containers (Compose) | Pulls the branch, `docker compose up -d --build` | Free: your own server |
| Cloudflare Pages | Uploads a folder (like `dist`) from this computer | Free plan |
| Fly | `flyctl deploy` to an app you made | Bills by use (about 2 dollars a month for the smallest machine) |
| Vercel | `vercel deploy` from this computer | Free Hobby plan (personal use) |

- Own-server kinds need a server from **Settings → Projects & building → Servers over SSH** first.
  Cloud kinds need no server.
- Cloud tokens are **project secrets**, never files: `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`, `FLY_API_TOKEN`, or `VERCEL_TOKEN`. They go into the deploy's environment
  only and are masked in the output. A missing one stops the deploy before anything runs.
- Sara never creates or pays for hosting: Fly deploys only to an app you made yourself
  (`flyctl apps create`), nothing makes bigger machines, and nothing changes your plan.

## Preview addresses per branch

- **Production branch** (default `main`) updates the live site.
- Type another branch under **Branch for a preview** and press Deploy: the card says it is a preview.
  - Cloudflare Pages: `https://<branch>.<project>.pages.dev`
  - Vercel: the preview address Vercel gives.
  - Fly: the app `<app>-<branch>`, which you make yourself.
  - Own server: `{branch}` and `{site}` in the commands and in the **Preview address** pattern (like
    `https://{branch}.preview.example.com`) are filled in at each deploy.
- The health check of a preview runs at its own address. The target lists the latest preview of
  each branch.

Local runs (builds, cloud command-line tools) have a time limit of 20 minutes and a CPU cap.

## In chat

- *"Deploy the shop to Pages."* (`ship_deploy`; the card shows the cost note)
- *"Deploy the login branch as a preview."* (`branch`)
