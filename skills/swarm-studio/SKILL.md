---
name: swarm-studio
description: Plan and manage bounded AI worker runs with the local Swarm Studio CLI. Use when the user says “let’s use the swarm”, requests a Swarm Studio setup, or asks to resume, review, pause or stop its work. Skip ordinary coding, unrelated agent tools and general questions about swarms.
---

Work from the user's target project. Use `swarm-studio.cmd` on Windows if PowerShell blocks the npm script. Run `swarm-studio --instructions` for the installed workflow. If unavailable, locate the supplied checkout or archive and use its README. Never guess an npm registry package.

- For an urgent stop, use the known workspace and `--stop-all` first and verify the result. A pause uses `--pause-rolling` and lets active work finish.
- For new work, run `swarm-studio . --onboard`. If already configured, read `--brief` and preserve existing settings, queue and shared budget. Use `--paths` for the schema and example, and `--guide "Trial and rollout"` for approval details.
- Gather the goal, monthly pool, project allowance and per-task cap from this conversation. Ask only for missing decisions. Check source scope, model rates and reviewer access. Keep secrets out of chat and configuration.
- Rehearse locally, then present the exact provider, scope, checks and estimated reservation. Wait for approval of that preview before paid work. Stop on changed scope, expired approval, unsettled charges or provider failure. Verify a proposal locally and request separate approval before applying or publishing.
- For status, report costs, holds, decisions and the next useful action. Prefer `--summary` or the shareable digest of `--completion`. Keep private URLs, code, approvals and credentials local.
