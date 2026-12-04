# Infrastructure as code

Open a project's page, tab **Build**, card **Infrastructure** (owner only; hidden in the Simple view).

## Starters

**Write the starter** writes files into the project. Files already there are kept unless you turn on
**Replace files already there**. No password or key is ever written into them.

- **Docker Compose**: `compose.yaml` (and a `Dockerfile` when there is none) for the app, with an
  optional Postgres or MySQL container whose password comes from the project secret `DB_PASSWORD`.
- **Terraform** (`infra/terraform`), one of:
  - a Docker host you have (free),
  - a Cloudflare Pages project (free plan),
  - a new Hetzner server (**costs money**: about 4 to 5 euros a month from the moment it is made;
    destroy it to stop paying).
- **Ansible** (`infra/ansible`): a playbook and an inventory for one of your servers from **Settings
  → Projects & building → Servers over SSH**. Sara signs in with her own key, read from the
  environment.

## Plan, then apply

1. **Make a plan** changes nothing: `terraform plan -out=tfplan`, `ansible-playbook --check --diff`,
   or `docker compose --dry-run`. It shows what would change (like *1 to add, 0 to change, 0 to
   destroy*).
2. **Apply** puts an approval card in the project's *Shipping* chat (Allow and Deny on the page too).
   The card shows **the plan** and **the cost note**. Nothing runs before Allow.
3. After Allow, Terraform applies exactly the saved plan.

An apply is refused when there is no plan, the plan is more than an hour old, the files changed since
the plan, or the plan has no changes. Make a new plan then.

Runs show in the jobs strip with a Stop button. Plans stop after 10 minutes, applies after 30, and
they use at most 2 cores (`nice`, `-parallelism=2`, `-f 2`). Cloud tokens are project secrets, passed
in the environment only.

## In chat

- *"Write a Compose starter with Postgres."* (`infra_plan` action starter)
- *"Make a Terraform plan."* (`infra_plan` action plan; an Ansible check asks first, since it signs in
  to your server)
- *"Apply it."* (`infra_apply`: asks you, with the plan on the card)
