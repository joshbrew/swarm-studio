# Assistant reference

## Global installation

Use the trusted copy with Node 22.12 or later. From the repository run `npm install --global --ignore-scripts --install-links .` or install the supplied archive with `npm install --global --ignore-scripts ./swarm-studio-1.0.0.tgz`. Verify with `swarm-studio --doctor`. Use `swarm-studio --instructions` for the assistant workflow, `--paths` for installed resources and `--guide` to list topics. `swarm-studio --install-skill` optionally adds a Codex skill to CODEX_HOME/skills or ~/.codex/skills. It refuses to overwrite a differing copy. Global installs are snapshots. Reinstall after editing source. Use `npm uninstall --global swarm-studio` to remove the commands. Project data, user-installed skills and saved credentials remain separate.

## Isolated installation

Find the supplied copy. Verify the source and use a dedicated install folder outside the target project. For a checkout or extracted ZIP confirm this file sits alongside the package manifest and lockfile, run `npm --prefix <absolute-repo-folder> run setup` for a clean install and local diagnostics and use `node /path/to/bin/cli.mjs`. For a supplied npm archive, create a fresh private tools directory with its own package.json (`{"name":"swarm-tools","private":true}`). Check that `npm --prefix <absolute-tools-folder> prefix` resolves there, then run `npm install --ignore-scripts --prefix <absolute-tools-folder> <absolute-path-to-archive>` and use the installed bin or `node <absolute-tools-folder>/node_modules/swarm-studio/bin/cli.mjs`. Use Node 22.12+ and an absolute project folder. For installed archives replace `swarm-studio` below with the absolute CLI invocation. Do not fetch a similarly named public package by guesswork.

## Start locally

Use Node 22.12 or later. Run these commands in the extracted repository.

```sh
npm run setup
node bin/cli.mjs example --rehearse
node bin/cli.mjs example --open
```

You can rehearse the sample offline. Before a model run replace the sample model ID with one installed on your server. For a separate project, run `node bin/cli.mjs /path/to/project --init` once, edit the resulting swarm.config.json, then run with `--check` or `--open`. The default source directory is src. No project scripts are executed during setup.

To create a portable npm archive, run `npm pack`. Follow the isolated installation steps above for that archive. The local bin is `swarm-studio`. Use it from an npm script or run `node node_modules/swarm-studio/bin/cli.mjs` directly. The private link opens on 127.0.0.1 port 4781. Ctrl+C stops the console. Keep the link private.

## Several projects

Pass multiple project directories to one launch or use a workspace manifest.

```json
{"monthly":100,"projects":["../client","../service"]}
```

```sh
swarm-studio --workspace workspace.json --env-file /private/path/keys.env --open
```

Paths in the manifest are relative to its directory. Use distinct project folders. Each has its own settings, queue, approval history, key selection and monthly ledger. Use the project switcher while other projects run. Without a shared budget file, a workspace monthly ceiling defaults to $100 for multi-project launches. Set it with the manifest or `--monthly`. It totals loaded project ledgers and active reservations only. Changing the loaded projects changes the total. It cannot track outside spend or other machines.

### Budget & go

Ask for three USD amounts. An example for a new project's swarm.config.json is `"limits": {"overall":100,"monthly":40,"task":5}`. These are the total for open projects, this project's maximum and the maximum for each task. $100 is adjustable. All reset by UTC month. A task's optional `maxUSD` can lower its limit. Retries, revisions, comparisons, reviews and outstanding reservations use the same allowance. Combined review and audit costs are split across participating tasks, rounding each share up to the next microdollar for the limit check. Amounts rely on configured rates and provider usage reports. They cannot cap a provider invoice.

For existing queues use **Budget & go → Save & preview**. The total is saved across open projects. When reopening with different totals, the lowest applies. A workspace or shared file ceiling still binds. Select the project to change its own limits. **Projects** shows progress and spend together.

The single-batch preview selects up to 32 eligible tasks in the first active phase. It weighs priority and dependent work, checks provider availability and avoids file overlap. A one-task pilot is optional. Inspect files and reservations before **Start API run**. Applying changes requires separate approval. **Advanced** includes worker count, per-run cap, budget comparisons and assistant drafts. Keep file permissions, dependencies, routing, review tiers and checks in configuration.

Use `--simulate 5,10,50` to compare amounts against saved limits and available providers without launching. This estimates how many ready tasks could fit across runs using individual estimates for up to 200 candidates. Always use a fresh batch preview to approve spending.

### Shared budget file

Use one private local JSON file outside all project folders to coordinate independent consoles and headless jobs. The example starts at $100. Repeat the first command with the operator's chosen monthly limit of at least one cent to change it without clearing usage.

```sh
swarm-studio --budget-file /private/team.json --set-budget 100
swarm-studio ./app --budget-file /private/team.json --open
swarm-studio ./library --budget-file /private/team.json --brief
```

Alternatively set `SWARM_BUDGET_FILE` to the absolute path in a trusted environment. Use an existing private parent folder on one machine. To run another console at the same time, add `--port 0` to choose an available loopback port. Opening a writer links its queue to that budget. Open every participating project once to register existing monthly charges. Keep supplying the same file. Previewing alone leaves the queue unlinked. Moving a queue can double count it. The effective spending limit is the smallest applicable task, run, project, workspace and shared balance. An explicit `--monthly` also limits the projects in this process. New project defaults are $100 monthly and up to $8 per run. Use Budget & go for the three monthly limits. Settings also controls the project and run limits.

The file records totals by hashed queue path and UTC month. Before a model run or comparison, a short exclusive lock protects the full reservation. After settlement, actual estimated charges and unresolved holds remain. Reopen the owning queue after an interruption to reconcile its reservation. Lowering the cap restricts future launches. Active calls can still finish. Unlinked projects, third-party usage and different machines are invisible. Also configure provider-side limits.

## Project file

Use [example/swarm.config.json](example/swarm.config.json) as a starting point. Files and folders use forward slashes. The config is data, with no executable imports.

- **name** and **instructions** give the title and short project conventions. Reviewers and editing workers see the instructions.
- **sources** selects folders. For example `[{"dir":"src"},{"dir":"shared","readOnly":true}]`. Options include recursive (default true), prefix (virtual path, defaults to dir), extensions and helpers (read-only filenames). Use explicit non-overlapping roots. Default extensions are js, jsx, ts, tsx, mjs, cjs, mts, cts and css. Hidden, linked and common sensitive or generated paths are excluded. Screening is imperfect. Keep secrets and personal information outside the selected sources. Reopen after adding files.
- **phases** is an ordered array of unique id, label and optional brief. The default phase is work. Resolve or skip earlier tasks to unlock later phases. A run cannot mix phases or overlap editable files. Review proposals before assigning those files again.
- **tasks** seeds the queue. Each entry has a stable id, title, brief, files, optional phase and optional area label. Use 1–6 files totaling at most 220 KB. Reopening adds new IDs. Existing tasks and settings stay intact. Edit saved briefs and budgets through the UI. Do not rename a saved phase. Use New task to add work directly in the console.
- **limits** sets initial parallel, cap per run and monthly project allowance. Defaults are 2, $8 and $100. Any positive safe integer worker count is accepted. Only selected jobs occupy slots. Each slot runs one task and its reviews in order. Tune concurrency to local resources and provider quotas.
- **reviewers** is an optional list of objects with id, brief, optional provider and after (an array of reviewer IDs). Each receives the original sources, assignment, proposed edits and direct predecessors’ reports. A reviewer without dependencies evaluates the worker directly. Forks, joins, multiple leads and chains are supported. Cycles are rejected. Independent nodes run sequentially within each job. Every reviewer has veto power. Requeue and revise blocked proposals. Every accepted change still requires a person to approve it in the console.

## Providers and keys

Use exported environment variables or an explicitly selected private env file. The process environment takes precedence over the selected env file. In the local console, Settings saves keys by default for each project path, provider profile, key alias and endpoint. The console uses a session override first, then a saved key, then the environment. Switching profiles clears the entry field. Disconnect lasts until restart. Forget removes the saved copy and restores any environment key. An unreadable entry blocks fallback until you replace or forget it.

The console keeps saved keys in ~/.swarm-studio-keys. Windows uses current-user DPAPI. Linux and macOS use unencrypted files with owner-only access (directory 0700, files 0600). Protect your account and backups. Uncheck the save option for memory-only use. Command-line jobs and MCP still need environment keys. When embedding the console, pass credentials: credentialStore() in workspace options. Offline and inspection modes skip key storage.

If a request fails, check for outstanding holds first. For exhausted quota, check the provider account and project balance before retrying. For temporary rate limits, wait before retrying. Review a fresh preview if the scope or cost changes.

No key values belong in project files. Use distinct SWARM_KEY_ aliases for separate credentials. Project files specify provider names. Here is an illustrative fragment with example rates. Replace model IDs and rates with your account values before spending.

```json
{
  "provider": "worker",
  "providers": {
    "worker": {"type":"openai","model":"gpt-6.3-astra","rates":[10,40]},
    "audit": {"type":"anthropic","model":"YOUR_CLAUDE_MODEL","rates":[5,25]},
    "local": {"type":"compatible","model":"YOUR_LOCAL_MODEL","keyEnv":null,"rates":[0,0]}
  },
  "reviewers": [
    {"id":"tests","provider":"local","brief":"Find missing test cases."},
    {"id":"lead","provider":"audit","brief":"Check the changes and findings.","after":["tests"]}
  ]
}
```

- **openai** uses OPENAI_API_KEY and the Responses API with high reasoning and structured outputs. Omitting providers uses the existing Astra default and [10, 40] estimates. Choose a model accessible to your project with the required capabilities.
- **anthropic** uses ANTHROPIC_API_KEY and the [Messages API structured output format](https://platform.claude.com/docs/en/build-with-claude/structured-outputs). Choose a Claude model that supports it.
- **compatible** uses Chat Completions and the [Jan desktop endpoint](https://docs.jan.ai/desktop/api-server) at http://127.0.0.1:1337/v1 by default. Set the precise model ID. For another endpoint, use `"baseEnv":"SWARM_URL_LOCAL"` with the base URL in that environment variable. A remote server requires HTTPS. Use SWARM_KEY_COMPATIBLE or a dedicated keyEnv alias. Only loopback endpoints permit null keyEnv and zero rates. Use zero rates only for genuinely unbilled models. Jan can route to remote providers. Disable tool execution on the server. Default mode requests plain JSON in the prompt. Set structured to true only on servers with strict JSON Schema support. Paid endpoints must return token usage.

## Optional controls

Use only the fields relevant to this project. The default setup needs no extra provider calls or Git. This fragment assumes named provider profiles and an existing src folder.

```json
{
  "memory": ["Consumers rely on stable component props."],
  "routes": {"Copy": "local", "Architecture": "worker"},
  "revisions": 1,
  "finalReviewer": "audit",
  "tasks": [
    {"id":"label","area":"Copy","title":"Clear label","brief":"Clarify the cart label.","files":["src/cart.tsx"],"focus":{"src/cart.tsx":["function CartLabel("]},"acceptance":["One item uses singular wording."]},
    {"id":"layout","after":["label"],"title":"Check layout","brief":"Fit the approved label at small sizes.","files":["src/cart.css"]}
  ]
}
```

- Use **goals** for automatic splitting. Give a goal the same fields as a task with an explicit list of up to 128 eligible files. The planner assigns one task per file, groups relative import cycles and requires dependencies first. Keep cycles within one task's scope. Use manual tasks for aliases, runtime dependencies or unrelated responsibilities in a single file. Generated IDs depend on the goal ID and file group. Check the graph before spending.
- A task's **after** names prerequisite task IDs. Approval or explicit skip unlocks children. Use **Workflow** to inspect phase order, dependency edges and reviewers. Project memory is a short list of reusable notes. Up to six approved parent summaries of 400 characters each pass to dependent editors as untrusted observations. Inspect these before switching providers. No shared transcript.
- **focus** selects up to five unique literal lines per assigned file, with 30 lines above and 50 below. Other assigned files stay whole. Editors must match visible text uniquely in the original. This saves input, not access permissions. Planning can still use the index and reviewers receive whole assigned files. Skip focus when broader context matters. Repeated previews reuse unchanged file entries in process memory. The preview reports local reads avoided, separately from model input saved.
- A task's **provider** overrides its area route, then the default applies. Use cheaper profiles for routine areas. Set positive integer **parallel** and **rpm** on each profile to limit active requests and starts per rolling minute. Use matching limits for profiles sharing the same endpoint and key alias in a workspace.
- **revisions** permits zero to three additional rounds after reviewer veto or check failure. Preview reserves all rounds. Each round sees the previous attempt and feedback and uses the original files. Repeated edits or oversized feedback stop the loop. **finalReviewer** names a separate combined review call over task briefs, criteria and edit pairs. Prefer a different model. Large combined requests require smaller batches. With final review or trusted checks enabled, inspect, apply, reject and undo successful batches together. Failed checks block application.
- **Results** and `--stats` show tracked attempts by worker model and area, including review costs. Monetary values there are integer millionths of a dollar. Applied changes exclude no-edit acceptances. Retry success counts approved revised attempts. Older untagged ledger entries still count toward budget. Time estimates use recent completed jobs. Use **Select unfinished** after interruption for a new preview. Finished proposals remain available. No paid request resumes silently.
- Export one project with `--template`. The JSON retains tasks, paths, review policies and key aliases. It omits project memory, run state, history, resolved credentials and trusted scripts. Review briefs and paths before sharing.

## Optional planning and review controls

Add only the needed fields. This fragment assumes three configured provider profiles and one reviewer.

```json
{
  "splitBytes": 96000,
  "packs": { "interface": ["Keep visible focus rings.", "Use existing typography."] },
  "consistency": [{"avoid":"Add To Cart","prefer":"Add to cart"}],
  "reviewers": [{"id":"design","provider":"review","brief":"Check keyboard use."}],
  "escalation": "senior",
  "tasks": [{"id":"labels","title":"Cart labels","files":["src/cart.tsx","src/items.tsx"],"packs":["interface"],"brief":"Standardize cart labels."}]
}
```

- Use **splitBytes** when creating a project. Oversized starter assignments split by file and relative import cycles. Dependent tasks wait for all parts. A single oversized file or cycle requires a narrower assignment. Keep stable IDs for saved work. **packs** are reusable notes selected by task. They travel with the template. Keep all notes non-sensitive.
- **consistency** blocks increases in unwanted literal text per changed file, including CSS or code patterns. Use project checks for semantic rules. **escalation** names a separate reviewer profile used on low confidence or disagreement. Its cost is reserved in advance. Every veto remains binding.
- Set **fallbacks** on a provider, e.g. `"fallbacks":["backup","local"]`. This explicit order applies per request without recursion. Only HTTP 404 or 429 refusals advance the chain. Transport failures keep the reservation. All destinations must be configured before starting, all file rules intersect, and each request reserves the highest possible price. Review recipients in the preview. Switches appear in the decision log.
- **Results → Forecast** or `--forecast` estimates queued work at current file sizes, including optional review and fallback allowances. It models separate runs in queue order, skips unaffordable tasks, and flags matching file sets, instructions, focus and criteria. Inspect dependencies before scheduling. Duplicate alerts never delete tasks.
- **Compare models** previews a single unlocked task on two to six profiles. Starting it uses the normal budget and sends the same editing prompt to each profile in sequence. No search, parent summaries, fallbacks, retries, reviews or source writes. Syntax, import, consistency and configured local checks run. Compare the last 30 outcomes, timings and costs under Results. Passing these checks cannot establish overall quality. Results can show up to 12 small proposals in memory for this session. One checked candidate can survive a restart for a separate review run. See “Coordinated work”. Trusted captures, if enabled, remain in private storage.

## Trusted checks

Named imports are checked for newly broken exports within the local index. This is best effort and does not resolve every build configuration. For builds, tests, lint and browser checks, launch a single project with `--checks /trusted/policy.json`. Keep this JSON and its Node scripts outside the project.

```json
{"scripts":[{"name":"Build","script":"build.mjs"},{"name":"Browser","script":"browser.mjs"}],"inputs":["package.json"],"timeout":60000}
```

Git must be available. Scripts run sequentially from a disposable detached worktree for each candidate and once more for a multi-task combination. It contains the approved index at its original relative paths, proposed changes and explicit support files. No dependency installation or copy of the full repository. Use trusted tooling installed beside the external scripts. Scripts resolve relative to the policy file, receive a limited environment and must exit zero. Output stays out of model feedback. Only names, timings and pass or failure details are recorded. The timeout is per script in milliseconds.

**A worktree isolates edits only.** Local checks can run untrusted code with your operating system permissions and network access. Review the scripts and their inputs. Use a disposable VM or container for untrusted projects. Leave checks off until approved.

### Worker-requested tools

Add `"workerTasks":["task-id","another-id"]` to a trusted script entry to let those workers request it while scouting. Omit it for an operator-only check. A worker with search access can request up to three distinct names allowed by the policy and provider profiles. It cannot supply commands, arguments or paths. The selected scripts run with `SWARM_STAGE=scout` against the unedited snapshot. Only name, pass/fail and exit status go back to the worker; replay uses recorded results. Candidate and combined checks still run independently. Enabling a tool can add a scout request to a task that previously needed no search. Review the updated reservation and `workerTools` in the preview.

For example, from the Khepri game directory in a sibling checkout layout:

```sh
node ../../swarm-studio/bin/cli.mjs . --rolling --use-project-key --checks ../../swarm-studio/example/khepri-tools/policy.json
```

This previews a batch without spending. The optional key flag uses saved credentials only for the named project and invocation. The example requires a trusted, installed Tinybuild checkout beside Studio. It bundles only indexed modules in memory, externalizes unresolved imports and never runs the game. A pass is a partial static check, not a gameplay test or a full build.

### Regression limits

Add `"gates":{"bundleBytes":{"growth":1},"accessibilityViolations":{"growth":0},"renderMs":{"max":300}}` to a trusted script entry. Growth is a percentage of baseline. Use max for an absolute ceiling. Both limits can apply. The script measures the project and writes a small JSON object of nonnegative numbers to `process.env.SWARM_METRICS`. Example output is `{"bundleBytes":24000,"accessibilityViolations":0,"renderMs":187}`. Missing metrics or an exceeded limit block approval. Scripts must measure the actual project. The package includes no browser, accessibility scanner or benchmark service.

Baseline checks run only the scripts that declare gates or capture images, in a separate worktree. Make each script self-contained. Both versions receive SWARM_STAGE. The proposal shows before, after and limits. Portable reports retain numerical results. Add `"unchanged":true` to a visual check to require byte-identical PNGs.

### Optional visual checks

Mark one of the trusted check scripts with `"visual":true`. It runs once on unchanged input and once on the candidate, in separate worktrees. Make each capture self-contained. Use a fixed viewport, deterministic data and a browser installed alongside your trusted scripts. After loading the local page, use e.g. `await page.screenshot({path:process.env.SWARM_SCREENSHOT, animations:"disabled"})`. The script gets `SWARM_STAGE` set to `before` or `after`. Write a PNG under 2 MiB and 16 megapixels. A nonzero exit or missing screenshot blocks approval. Different PNG bytes flag the pair for visual inspection under **View proposal**. The script can enforce additional requirements. Screenshots live in the private state folder and are excluded from requests and reports. Use synthetic data.

## Inspection and recovery

- **Decision log** in a task shows the routing rule, likely affected callers, routes and tests, and up to 12 attempts with references, costs, decisions and checks. Impact follows indexed relative imports. Dynamic loaders and path aliases can be missed.
- **Review run** shows the effective worker count. Studio alternates provider queues in order, limits worker slots for large prompts (96,000 bytes or more), and halves concurrency near 85% of the available limit. The original full reservation still applies. At most 64 small matching search plans are reused within a session. A source, scope, provider or search prompt change invalidates reuse. Edits and reviews always run fresh.
- **Preview outgoing context** shows initial worker inputs, the search boundary and reviewer access. Later queries depend on responses. Optionally add `"files":["src/public/","src/main.ts"]` to a provider profile. Use exact aliases or folders ending with a slash. The intersection across participating profiles restricts assigned files and searches. A restricted worker skips parent summaries. These rules govern files. Keep briefs, project memory and reviewer instructions appropriate for all recipients.
- Set `SWARM_REDACT_*` environment variables to literal values to mask in outgoing prompt strings (4–2048 characters, up to 64). Exact matching cannot detect fragments or encoded variants. Keep sensitive data out of the index. Edits containing a redaction placeholder are rejected.
- **Revision feedback** takes an optional 800-character note for the next attempt and a rating when requeueing. Rejections of combined batches apply to all members. **Results** shows each reviewer's final verdict against approvals and explicit ratings. Disagreement alone does not establish an error.
- **Results → Find retries** selects stopped or failed tasks, or queues a fresh recheck when approved files, references or imported inputs change. Existing edits and undo records stay in place. Preview before spending. Older attempts without fingerprints have no automatic change detection.
- **Results** lists unresolved reservations. Match the attempt and all prior calls in that attempt to your provider records. For new holds, you may paste only the missing request’s usage object to estimate the total with the original rates. Confirm the total in USD and a unique, non-secret reference before replacing the hold. This changes local accounting only. Without confirmation the hold remains. No billing credentials or provider polling are required.
- **Check setup** and `--health` check local model configuration, keys, scope, starter differences, check inputs and Node dependencies. No provider access test. Run `--reruns` for retry candidates or `--handoff` for the next batch, last six attempts, issues and next step. **Export report** and `--report` produce JSON of attempts, decisions and costs. Review project names, paths, identifiers and model names before sharing. Run reports omit source, receipts, notes and images.

## Recovery and checkpoints

Only one writer can own a queue on a local filesystem. Launch projects sharing an allowance together. The lock cannot coordinate unrelated projects using the same API key. Close programmatic managers with `manager.close()` or `workspaceHandle.close()` after all runs finish. A new local writer can reclaim a dead process's lock. Keep state on a drive supporting hard links. An uncertain owner blocks writing.

Before changing files, Studio records originals and expected hashes in the private folder. Reopening a writer rolls back unfinished edits if every affected file still matches an expected version. Resolve external edits before retrying recovery. **Undo edits** can also restore all still-applied tasks from one run, including independently approved tasks. A newer edit stops the restore. Existing usage stays charged.

## Assistant connection

Launch `node /absolute/path/bin/cli.mjs /absolute/project --mcp` as a local stdio server. For multiple projects replace the path with `--workspace /absolute/workspace.json`. Use the [MCP stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Launch paths are fixed. The assistant can list projects and tasks, inspect health, status, forecasts and previews, and read one proposal by ID. Proposals contain private code. Only connect trusted clients.

The default tool list is read-only. Add `--allow-queue` to let the assistant add a proposed task while the console is closed. It cannot launch models, call scripts, apply edits, restore files or change spending limits. Reopen the console to approve runs. No network listener is opened by this interface.

## Compact handoff

Run `--next` between sessions. It reads the saved queue, includes new starter IDs and leaves the ledger and statuses untouched. It identifies the earliest unfinished phase, counts all statuses and lists up to 12 items needing attention and 12 reasons tasks were excluded. It suggests one batch in queue order, up to the worker count or 32 tasks. The suggestion skips retries, overlaps and excess reservations. The limit applies only to suggestions. Use **Suggest batch** in the console to select tasks for the current project. Neither operation launches workers.

For multiple projects `--next` allocates the shared balance in workspace order and defers suggestions during running or waiting work. A stopped process may leave an interrupted queue. Reopen the console to recover. Environment checks cannot see keys entered in an existing session. Review the current console preview before starting.

Use `--reviews --task ID` for one pending proposal with the assignment and original line locations. A changed or unreadable file suppresses locations. Reject stale proposals and regenerate. Use one project path when IDs repeat across projects.

## What runs

`--check` prints JSON with the source scope, graph, provider readiness, conflicts and per-task reservations. `--rehearse` adds sample context matches. Both read project declarations without starting the server, spending credits or changing queued tasks. The interactive rehearsal also simulates scheduling for the current queue. The preview before Start API run is authoritative for saved tasks.

Workers have no shell or unrestricted path access. The local index holds up to 16 MiB, capped at 1 MiB per file. With other files available, the planning model sees highlights and up to 32 ranked filenames with symbols in a 4 KiB shortlist. Literal search still covers the full eligible index. Tasks without additional references skip this request. The inputBytes fields measure UTF-8 JSON input before lookups. They exclude instructions, schemas, reviews, outputs and transport overhead. Up to eight literal or line queries return a combined 24 KiB of excerpts. The editing request sees these excerpts and the assigned source or its selected focus ranges. Reviews see only the assigned originals, proposal and upstream findings. Results are untrusted. Syntax checks do not prove behavior or security. Inspect changes, approve locally and run the project’s own tests. Undo requires the applied file contents to be unchanged.

Reservations use configured USD rates per million input and output tokens, an input byte estimate plus overhead, and output ceilings of 4,096 for scouting and each review and 12,288 for edits. Large inputs may need splitting. Actual charges can differ from estimates. Configure provider-side limits too. Missing usage or uncertain in-flight calls retain a reservation. Spend resets by UTC month. Transport failures never retry automatically. Keep the private state folder (.swarm-studio by default) out of packages, public directories, backups you share and source control. It contains proposal text, original files and accounting. Do not delete it to reset work.

`--reviews` returns pending proposals and findings as local JSON for another assistant to inspect. It includes code. Treat it as confidential. The chat assistant does not automatically receive these results or continue working after a conversation ends.

## Extension points

All implementation modules below live in `src/`. The global command launchers are in `bin/`.

- CLI and JSON handoff in src/cli.mjs. Public ESM exports in src/index.mjs. Project declarations in project.mjs. Example configuration in example/swarm.config.json.
- Context and edits in context.mjs and proposals.mjs. Scheduler and spend tracking in manager.mjs. Reviewer graph validation in project.mjs and execution in review.mjs.
- Provider integration in providers.mjs. Preserve origin checks, no redirects, token accounting, review gates and the editable file boundary. For offline simulations inject a worker into Manager or workspace.
- Run `npm test`, `npm run format:check` and `npm run test:packed` in the repo. Keep real keys, machine-specific paths, generated output and project data out of commits.

## Knowledge, roles and routing

Open **Knowledge** to write a local note or draft one from an approval or rejection. Notes start private. Review the wording before enabling a note. The newest six enabled notes matching the task area or all areas go into guidance for editors, planners, reviewers and comparisons. Review the outgoing context first. Edit, disable or delete individual notes here. Changes affect future requests. They cannot retract prior requests or erase the independent billing and review log. Up to 48 notes per project, 320 characters each.

In **New task → Dependencies, checks and worker**, choose an area and specialist. Built-ins include frontend, backend, security, testing and performance. Project configuration can add or replace briefs. Related terms improve local file ranking without an extra call. Add project vocabulary when the code uses different names. Example project fields follow.

```json
{
  "specialists": { "accessibility": "Check focus order and keyboard dismissal." },
  "concepts": [["basket", "hamper", "selection"]],
  "adaptive": { "profiles": ["default", "local"], "minSamples": 3, "minApproval": 0.8 }
}
```

Adaptive routing is optional. Only list profiles allowed to see the task and notes. A task override or area rule wins. Otherwise Studio looks at up to 30 matching outcomes per profile among the 100 recent decisions in Knowledge. It matches area, specialist, model, endpoint, rates, file rules, fallback list and extension manifest. It skips missing credentials, placeholders, disallowed files, uncertain charges, switched providers, empty approvals and excluded decisions. Applied edits count as successes. Failures, rejections and undos count against the rate. Profiles with at least minSamples verified applied edits rank first by historical cost per verified edit. Otherwise use cost per applied edit. Ties favor higher acceptance and shorter elapsed time. This is historical task spend including individual reviews. Combined review is budgeted separately. With insufficient evidence it uses the normal project default. There are no automatic experiments. Inspect the rationale in **Review run** or exclude individual results from Knowledge without changing spend.

Example task fields follow. Include each required test in the editable files of a single task. Keep that task together when sizing.

```json
{
  "id": "labels", "area": "UI", "title": "Clarify totals",
  "brief": "Show the unit alongside each subtotal.",
  "files": ["src/total.ts", "src/total.test.ts"],
  "specialist": "frontend", "refine": true, "testFiles": ["src/total.test.ts"]
}
```

- **refine** adds one reserved planning call to the worker profile before editing. The planner receives the brief, filenames, guidance and feedback. Its proposed criteria, risks and tests are advisory. See **View proposal**. Comparisons omit this pass.
- **testFiles** asks the editor to generate regression coverage in existing JS or TS test files. A structural check looks for test or it and changed expect or assert lines after compilation. This cannot prove meaningful coverage. Use trusted checks to run your suite.
- A trusted script may declare `"affects":["src/components/","src/main.ts"]` using indexed aliases. In multi-task runs unrelated candidate checks may wait until combined verification. Matching includes indexed callers. Missing or truncated impact data falls back to full checks. Omit affects for global checks. Single tasks and combined batches require full verification before approval.
- MCP **projects** lists specialist names. **queue_task** also accepts area, specialist, refine and testFiles when queue access is enabled. **preview** reports routing, active note count and task options without copying note text.

## Portability and local Git

```sh
node bin/cli.mjs app library --monthly 50 --bundle team.json
node bin/cli.mjs newApp newLibrary --restore-bundle team.json --workspace new-workspace.json
node bin/cli.mjs --workspace new-workspace.json --rehearse
node bin/cli.mjs app --git --open
```

Bundles carry project templates, task assignments, specialist briefs, routing, limits and review policies. They omit source, credentials from the environment, console notes, project memory, history, trusted check programs and host functions. Check all free text and filenames before sharing. Supply destination folders with matching source files in export order. Existing configurations and default queue folders are refused. The optional new workspace manifest stores local paths and the shared allowance. Set matching environment aliases locally. Restore starts with fresh accounting, so adjust limits for credits already consumed.

Use **Prepare branch** on an applied task in a trusted repository launched with `--git`. Review the applied files from the same run and copy the optional pull request draft. Confirmation creates a local branch at HEAD with one grouped commit. Files must be tracked, match HEAD before the edits and still match the approved changes. A temporary index keeps the checkout and staged work intact. This uses Git plumbing with hooks disabled. Run required repository checks and signing steps separately. There is no push or remote PR creation.

## Trusted host extensions

Pass `extensions` to Manager or workspace from your own trusted Node program. Use a new version whenever behavior changes. Project JSON and models cannot load code. Extensions run with the host's privileges. Keep tools and embeddings local, deterministic and free of side effects since previews can invoke them.

```js
const extensions = {
  version: '1',
  providers: { local: myAdapter },
  tools: { conventions: ({area}) => area === 'UI' ? 'Use existing design tokens.' : '' },
  checks: { noDebug: ({changes}) => [...changes.values()].every(s => !s.includes('debugger;')) }
}
const studio = workspace([root], { extensions })
```

- A provider adapter overrides a configured profile name. It receives `(key, body, signal, profile)` and returns `{text, usage: {input_tokens, output_tokens}}` with JSON text. Honor the configured endpoint, cost assumptions, response schema, token ceiling and cancellation. Studio still enforces reservations and usage accounting.
- Tools return up to 320 characters of guidance each from task metadata. Optional `embed(text)` returns a nonzero numeric vector of fixed dimension up to 2048. Cosine similarity ranks permitted file names and symbols against the task. Unchanged rows reuse vectors in memory. No embedding model ships with Studio.
- Checks receive `{changes, signal, combined}` and must return true to pass. Async checks must honor cancellation. Exceptions block approval. Check names and the extension version participate in approval freshness.

## Scaling, replay and CI

Start a fresh chat with `--brief` or MCP `brief`. It lists status counts, recent completions, attention items, blockers, a few next tasks and budget information. Expand with `--next`, `--handoff` or a single `--reviews --task ID` only as needed.

### Coordination and cost

- Give related tasks the same optional `contextGroup` research goal (up to 160 characters). Set it in the task editor, configuration or MCP queue. Group searches omit task briefs and source highlights. Matching plans share one in-flight search within a batch. Up to 64 recent lookup plans can be reused in memory for matching prompts, source snapshots and profiles. Editors still receive their assigned code and bounded excerpts on each request.
- Up to three approved summaries from the same group, phase and worker profile can accompany later tasks, alongside explicit prerequisite findings (six total). A file-restricted worker or fallback disables incoming summaries. Inspect findings in the preview. Treat them as untrusted suggestions. Use prerequisites for required sequencing.
- A free worker slot takes a ready task from the approved batch when another endpoint is busy. Three qualifying failures less than two minutes apart pause that endpoint, credential alias and model for a minute in the current workspace process. A configured fallback can take over. Uncertain charges still stop the run and hold funds. A successful response clears the failure count.
- Preview and Forecast flag overlapping writes, direct imports and shared callers. These warnings are bounded and depend on indexed imports. Overlapping writes remain blocked. Failed checks skip paid reviews. Repeated edits or unchanged blockers stop the revision loop.
- **Split task** previews smaller assignments ordered by imports, preserving cycles and prerequisites. Set project `"autoSplit": true` to queue eligible pieces after a single task stalls or hits a size or scope error. Required test pairs stay together. Preview the new queue before spending again.
- Results → Forecast or `--forecast` shows the full reservation and a separate projection. The latter uses up to 30 settled decisions among the last 500 entries for matching area, specialist and worker configuration, including unsuccessful attempts per completion. Below three completions it uses the reservation. Budget gates always use reservations. Results → Prompt usage and `--report` separate approximate UTF-8 input bytes by purpose from actual reported tokens by stage. Report amounts are in millionths of a dollar unless labeled USD.

### Regression proof

For a task with `testFiles`, add a standalone script to the external trusted check policy described above.

```json
{"scripts":[{"name":"Title regression","script":"proof.mjs","regression":true}]}
```

In the test-only worktree (`SWARM_STAGE=regression`), exit 42 only after observing the intended assertion failure. An unexpected pass, setup error or any other exit blocks the proposal. In the worktree with the fix (`SWARM_STAGE=after`), require exit 0. Keep this script separate from visual checks, metrics and `affects`. Tasks without test files and combined batch checks run the ordinary pass. Use a trusted runner that distinguishes the target failure from unrelated errors.

### Headless review

Run against one project with a persistent private state directory. Use the same shared budget file for separate local processes. Otherwise allocate budgets independently.

```sh
swarm-studio ./app --headless totals,labels
swarm-studio ./app --headless totals,labels --approve APPROVED_TOKEN
swarm-studio ./app --reviews --task totals
```

The first command only previews. Show the operator the tasks, recipients, file access, checks and maximum reservation. Require a protected approval step to supply the exact `approval` value to the second command. A digest detects stale plans. Anyone able to run the CLI can generate one, so control access to credentials and trusted scripts in CI. Never pipe preview output straight into approval. Keep the project path, queue, sources, settings, checks, recording choice and monthly limit unchanged. The writer verifies the plan again. Exit 0 indicates all proposals reached review, 2 indicates unfinished or blocked work and 1 indicates an error. No source edits are applied. Inspect and approve edits separately in the console.

### Offline replay

Add `--record` to console startup or both headless commands. For eligible proposals this stores masked request fingerprints and filtered model replies in private attempt files (up to 2 MiB). Replies can contain source code. Keep recordings private. Run `swarm-studio ./app --replay totals` against the same inputs before applying changes. Replay checks the latest recorded individual proposal against stored responses and check results without provider calls, trusted scripts, host extensions, final combined review or writes. Changed input or divergent output fails replay. Rerun real checks to verify behavior.

## Local planning and review

- **Project map** or `--architecture` recomputes a compact summary from the allowed index. Folder and test counts, frequently imported files and possible entry points are heuristics. Check dynamic imports manually. MCP also exposes `architecture`, `recipes` and `optimize`.
- **New task** offers five editable recipes. Use `--recipes` for reusable briefs and acceptance checks. Choose files explicitly. Priority ranges from 1 to 5 and defaults to 3.
- **Fit priorities** or `--optimize` considers the first 80 eligible tasks by descending priority in the active phase. It keeps up to 64 candidate batches per step and favors higher summed priority, then lower reservations. It respects disjoint edits, prerequisite approvals, configured workers, limits and provider readiness. The bounded search can miss a better combination. Preview again before launching. **Suggest batch** retains queue order.
- Preview shows an advisory difficulty score based on scope, input size, dependencies and retries. Low difficulty can suggest a lower-priced configured profile. The recommendation does not change routing, file permissions or reasoning settings.
- **Recheck locally** reruns validation and trusted checks on an existing review, including the combined batch. It never requests another model response. Changed search references are flagged for manual inspection. Changes to assigned files, indexed dependencies, check inputs or review rules require a fresh review. Failed or interrupted checks block approval. Older proposals without input stamps cannot be revalidated.
- **Rebase a local review batch** with `manager.command('rebaseGroup', {id})` then repeat with the returned `token` to run individual and combined checks. Only for unchanged edit anchors and check policy, with no model reviews. No spend or application. Review surrounding changes before applying.
- **Hold a single proposal** via the operator API: `await manager.command('holdAndRecheck', {id})`. Only for locally combined batches awaiting review without a combined model verdict. Reruns the remaining proposals' individual and combined checks before moving the held task to Changes. No spending or edits. If the checks fail, the original group stays together and needs rechecking. A successful split still requires explicit approval of the new group.
- Rate individual requests for changes in the proposal, including earlier revisions. Ratings inform Results and do not override a veto. **Compare recent runs** shows up to 20 batches. Review applied edits, failures, tokens, costs and elapsed time together. Applied counts reflect operator decisions.
- **Results → Clean up local artifacts** previews old recordings, screenshots and discarded proposals. Choose the retention window and explicitly confirm the displayed selection. Keep pending reviews, recovery files, undo backups and the ledger. Old screenshots for completed work and replay recordings can become unavailable.

### Provider diagnostics and caching

Use `--health` offline first. With approval, `--diagnose` sends authenticated metadata requests to configured providers. It uses the [OpenAI model endpoint](https://developers.openai.com/api/reference/resources/models/methods/retrieve/), [Claude model endpoint](https://platform.claude.com/docs/en/api/models/retrieve) or the compatible server's models list. Exit 2 means at least one profile is unconfirmed. Metadata access alone cannot establish generation, quota or structured output support.

Optional profile `cacheRates` is a pair of read and write prices in USD per million tokens. Supply current account rates. Omitted rates use the ordinary input rate for both. Reservations use the highest configured input rate. Results distinguish ordinary input, cache reads, cache writes and repeated instruction bytes. Repeated instructions are only a reuse opportunity. Exact duplicate references are removed before requests. Stable source and reference fields precede variable feedback. See [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching/). For Anthropic only, `"cacheInstructions":true` with explicit cache rates opts into an [ephemeral instruction cache](https://platform.claude.com/docs/en/build-with-claude/prompt-caching). Provider reporting and actual billed rates can differ. Check the account ledger.

## Scheduling and evidence

Start with `swarm-studio --doctor` after installation. Use `--scale` for rolling queue benchmarks. This tests the package files, local queue, a simulated edit, syntax verification and apply in a temporary project. `--benchmark` runs suite 1 on temporary JavaScript projects. It compares the same four label changes separately and combined, verifies output and requires a conflicting pair to fail. Calls and prompt bytes are measured locally. Cost uses simulated token counts and example rates. Elapsed time varies by machine. Neither command needs keys or a network. For a desktop shortcut use `swarm-studio-desktop <project>` or `node /path/to/bin/desktop.mjs --workspace file.json`. It uses your browser and an available local port. Close the server with Ctrl+C.

Unversioned project settings remain supported. `--migrate` previews a move to `"schemaVersion": 1`, including legacy workers → limits.parallel and budget → limits.monthly. After approval, repeat with `--approve TOKEN`. It keeps a sibling .v0.bak copy, refuses conflicts and leaves saved queues and their existing limits alone.

- Select two to four independent tasks and choose **Combine tasks**. Compare briefs, criteria, files and reservations. Compatible fresh assignments can share a worker when the reservation drops or both are free. Restore them before the first attempt. Queue changes never approve a run. Review related test suggestions in the preview. These come from imports and file names in the permitted index. Only trusted checks execute.
- The scheduler prepares the next job locally while waiting and checks freshness before execution. Set `"adaptiveConcurrency": true` to reduce new starts after slow responses, provider throttling or failure. Recovery stays within the previewed worker allocation, including any near-budget reduction. Two matching blockers on separate tasks stop further revisions on a third matching task in that batch. Check Results for repeated fingerprints.
- Set `"localFirst": "jan"` to prefer a configured zero-rate compatible loopback profile without fallbacks for simple independent single-file work. Explicit routes take priority. Ineligible tasks, reviews and escalation may still cost money. With an escalation profile, `"escalateHard": true` also requests review for difficulty 4–5 and revision rounds. Vetoes still stand.
- Set `"sharedSymbols": ["PAGE_SIZE", "--accent"]` to block disagreement between changed files for simple single-line literal constants or CSS declarations. Use trusted tests for dynamic values and broader conventions.
- Add `"covers": ["Totals include tax"]` to a trusted check for an exact task acceptance criterion. Unmapped criteria require manual review. Deferred checks require combined evidence. Screenshot comparisons highlight adjacent changed tiles at preview resolution. Mark intentional regions for this view only. This cannot waive a failed gate.
- **Results** and `--report` show monthly project spend per verified applied task. All listed criteria need passing evidence, or regression proof when there are no criteria. Holds postpone the ratio. The suggested daily pace divides the remaining balance by UTC days left, including today. Loaded projects share it by queued priority subject to project limits. This is advisory. Consider pausing if at most one of the last five decisions resulted in an edit.
- Set `auditProfile` to a configured reviewer profile without fallbacks. Close the writing console, find a batch ID in `--report`, then preview `--audit BATCH` with the same project and budget settings. After explicit approval repeat with `--approve TOKEN`. One separate model request gets the task IDs, briefs, criteria, paths and proposed edits across the batch. It sees no worker summaries or prior review decisions. This is a patch review. Current proposals must still exist and fit one request. The verdict is printed for the operator. It cannot approve or apply changes.

## Optional investigation and review tools

- **Local context** Use `--symbol calculateTotal` for likely definitions, imports, callers and references. Matching is heuristic. The private symbol cache stores outlines by content hash and reuses them after restart. Set `"autoFocus":true` to use focused excerpts for eligible unambiguous declarations. Attach up to six source paths to a project note to retire it automatically when those files change.
- **Assistant drafts** With `--mcp --allow-queue`, use `propose_task` to leave a draft while the console is running. Accept or dismiss under **Budget & go → Advanced → Assistant drafts**. Direct `queue_task` still needs the writer closed. A verification suggestion beginning with `Follow-up:` offers a dependent task for manual editing. Neither path starts a run.
- **New source files** Close the console. Preview `--new-file src/new.ts` and inspect the path and placeholder. Repeat with `--approve TOKEN` to create it exclusively in an existing editable JS, TS or CSS folder. Reopen and assign the file normally.
- **Other languages** Opt in through `sources[].extensions` using suffixes without dots. Include the default suffixes you want to keep. JSON has local parsing. Python, Rust, Go, Java, Ruby, Markdown, HTML and SQL (py, rs, go, java, rb, md, html, sql) need an unconditional trusted external check to verify changes.
- **Recovery** Set `"recoverIndependent":true` to retain eligible isolated passing proposals after a partial failure. Studio checks transitive dependencies in both directions, including callers outside the display list. If an older run stopped before combined checks, use `await manager.command('recoverIncomplete', {id})` with an individually passing member of that incomplete batch. The operation reruns local checks on all its independent passing members and returns them to review only. It cannot recover rejected edits, changed inputs or batches with a final model reviewer. No paid calls or source edits. Review before applying. For a stale single proposal with human review only, **Rebase edits** requires unique unchanged surrounding text and fresh verification. Requeue ambiguous, grouped or model-reviewed work.
  This includes changes to an indexed import when the assigned files themselves have not changed. Inspect the dependency changes before approving the new preview. Rebasing never applies the edits.
- **Review quality** Previews flag missing acceptance criteria. Reviews flag large replacements, extra abstractions and external imports. Results show pilot advice, reviewer ratings and repeated instruction sizes. Set `"specializeReviews":true` to suggest a lead with at least three ratings and 75% useful feedback for the area and model. Existing reviewers remain required.
- **Local models** Use `--offline`, `SWARM_OFFLINE=1` or `"offline":true` for zero-rate profiles on 127.0.0.1 or [::1] only. This excludes host extensions and external checks. The local model server controls its own network behavior. Inspect `--presets` before copying provider and reviewer settings into another project. It omits credentials and tasks.
- **Evidence** Use `--project-benchmark` for local first and repeat indexing times, snapshot and queue fingerprints and a suggested reservation. Use `--readiness` to check unfinished or skipped work, evidence, stale changes and held charges before manual release review. Neither command invokes a model.
- **Browser checks** In a trusted Playwright check, import `tracePage` from the package and call `await tracePage(page, { widths: [390, 1280], steps: { openCart: async page => page.getByText('Cart').click() } })`. Supply `reset` for repeatable state and optional `analyze` for a numeric violation count. Use returned events and metrics or the configured SWARM_METRICS file for interaction timings, overflow, missing names and missing image descriptions. These signals cover only the states exercised.

## Offload a task as you work

Use `swarm-studio PROJECT --delegate -` with a single JSON object on stdin. For example, in PowerShell:

```powershell
@{ title = 'Show brake jets'; brief = 'Match the visible jets to counterthrust, including lateral braking.'; phase = 'flight'; files = @('src/jets.js'); acceptance = @('No thrust at idle') } | ConvertTo-Json -Compress | swarm-studio.cmd . --delegate -
```

Use a configured phase ID and editable file aliases. The fields match MCP `queue_task`, without a project selector. You can also pass the JSON as one argument; prefer stdin for private briefs. With an idle project you get a queued task ID. With an active writer you get an assistant draft for review. Neither changes a running batch, contacts a provider nor authorizes spending. Add the new task ID to a trusted script's `workerTasks` before previewing if that worker should be able to request it.

## Rolling queues

For one approval covering multiple **fixed** batches, use `swarm-studio . --series-usd 20`.
This free preview lists up to 32 consecutive batches of ready work, within the given session ceiling
and the normal per-run, review, team and project limits. It assumes every earlier batch uses its full
reservation and waits for review. Check each assignment, provider, file scope and check policy.
Only after approval, repeat with the same options plus `--approve TOKEN --confirm-usd TOTAL`
using the preview's token and six-decimal confirmUSD. Use `--use-project-key` for both calls if needed.
The series stops on a changed plan or incomplete batch, never substitutes new work for savings, and
does not apply edits or unlock dependencies. Review the outputs separately, then preview again.

For an operator at the terminal, a bounded foreground session can refill rolling batches without interactive prompts. Run from the target project:

```sh
swarm-studio . --preview-continuous-usd 5 --use-project-key
swarm-studio . --continuous-usd 5 --use-project-key
```

The first command is free and shows the first batch only. **The second command authorizes spending immediately** on the current eligible queue, up to $5 total in this example. Omit `--use-project-key` to use normal credential preferences. This flag reads the selected project's saved credentials for this invocation only. No permissions are read from the project configuration and no Studio preferences change.

Each refill respects the remaining session balance and all usual project, run, shared and task caps. Reservations use estimated worst-case charges; unused funds return to the session as charges settle. It stops at a full review inbox, changed sources or project configuration, a failed batch, pending charges, a month boundary, or no eligible work. Ctrl+C drains active work. It never applies edits, publishes, retries failed tasks or generates new tasks. Resolve existing reviews before starting if the inbox is full. The ordinary rolling preview and token workflow remains unchanged.

Use **Budget & go → Keep workers busy → Save & preview** or run `swarm-studio ./app --rolling`. Explain the scope, recipients, estimated maximum, deferred work and review requirements. Only after approval of that exact plan, repeat with `--approve TOKEN`. Keep the process alive. One writer controls a project. Close its console before launching from the CLI or start from the console directly. The read-only MCP tools `rolling_status` and `rolling_preview` summarize progress and preview the first ten assignments. Inspect the full CLI preview before approval.

The three monthly budgets and per-run maximum apply to the entire approved queue. Studio reserves the queue before work starts. Only ready tasks in the earliest unfinished phase qualify. Selection favors priority and prerequisites that unlock other work. A pending review or another selected task owns its files exclusively. Missing providers, shared files, dependencies and insufficient allowances leave tasks for a later preview. Approving one plan never authorizes new tasks, automatic application or another phase.

- **Throughput** Workers refill free slots within the worker setting, processor and memory estimate, provider limits and budget. Rolling runs reduce concurrency on slowdowns and failures. The project index and permitted context lookups are reused. Combined local checks use groups of up to 32, or four with a final model reviewer. Each group completes before the next. Run cross-group project tests after applying approved changes.
- **Progress** Use `--rolling-status` to see queue counts, team totals and the project ledger. Team totals include descendants, so avoid adding a parent and its children together. The console shows 80 tasks per page. Select all covers the phase.
- **Pause** Use `--pause-rolling` from the same machine, Ctrl+C in the running CLI, or the console pause button. A pause request takes effect at dispatch boundaries. Active tasks or the current verification group drain. Confirm the stage before closing. Stop run attempts immediate cancellation. Pending requests may incur charges.
- **Recovery** Task and charge changes are journaled privately during execution. Reopen after a crash. Review stopped work and reconcile uncertain charges. Preview again to continue queued work. The new preview may include other eligible tasks. Never resubmit an old token or automatically retry paid work.
- **Measurement** `--scale` tests in-memory selection and dispatch for 100, 1,000 and 10,000 simulated assignments at 16 active slots. It excludes filesystem, source analysis, provider latency and verification. Use `--project-benchmark` for local indexing and `--stats` for real costs and timings.

### Optional organization controls

Use a private shared budget file on the coordinator machine. Initialize the total once with `--budget-file /private/org.json --set-budget 100`. Then run `--budget-file /private/org.json --set-budget 50 --department product` to assign a department limit. Supply that file to every participating project. Set `"department":"product"` in each relevant project before use. A registered project keeps its department for the UTC month. These controls assume trusted project administrators. They are local accounting controls, without provider-side billing enforcement.

Example configuration fragment for a project whose provider profiles and reviewer IDs already exist

```json
{
  "department": "product",
  "limits": {"monthly": 40, "task": 3, "cap": 8, "parallel": 6},
  "teamLimits": {"Shop": 25, "Shop/Checkout": 12},
  "teamLeads": {"Shop": "quality"},
  "workerPools": {"Shop": ["east", "west"]}
}
```

Task areas like `Shop/Checkout/Forms` inherit every parent limit. The closest named lead gets additional review guidance. Existing reviewer prerequisites and vetoes still apply. Configure each worker machine as a separate compatible provider with its own HTTPS endpoint in an environment variable, file rules and concurrency limit. An explicit task provider or exact area route takes precedence. Otherwise the closest pool assigns a stable profile by task ID before preview. Review every destination including fallbacks. Only model requests are distributed. The coordinator owns the queue, files, checks and approvals. Keep its private console on loopback.

## Coordinated work

Start with `--onboard` even before setup. It looks for common folders and project files at the root without reading their contents. Skip questions already answered in chat. For an existing queue, use `--brief` then `--summary` (MCP `executive_summary`). **Live teams & spending** shows the hierarchy, active assignments, estimated spend and outstanding holds. Expand a team to see up to 40 assignments. **Project summary** flags similar briefs and shared research goals. Check them before combining work. Separate files may need separate changes.

The $10, $50 and $100 scenarios are examples. Change the amounts with `--simulate`. The ready count samples up to 200 queued tasks using individual reservations. Historical estimates require three verified applied edits this month and no holds. They assume comparable tasks and unlocked dependencies. Use a fresh preview before spending.

### Rules and follow-ups

Optional project fragment

```json
{
  "policies": ["Never touch authentication", "Prioritize mobile", "Require two reviewers for payments"],
  "draftFollowups": true
}
```

These three sentence patterns support other short topics too. Unsupported sentences fail configuration. Exclusion matches filenames, directories and aliases. Authentication also covers login, sign-in and session paths. Inspect the file list since generic filenames can contain sensitive logic. Priority matches area, title, brief and filenames within existing phases. The review rule requires at least that many configured reviewer identities. Reviewers without an area filter cover every task. See “Choosing reviewers” below. Use distinct providers if independence matters.

Workers can suggest up to two follow-ups. When enabled, approving the parent puts eligible nonduplicate suggestions in **Assistant drafts** with the original files and a dependency on the parent. The suggested ceilings divide remaining headroom at that time. Drafts reserve nothing. Review the wording, provider, scope and limits before approving a new run. Approved parent and grandparent summaries and eligible shared research are capped at six short notes. An unchanged failure or alternating cycle can stop further revision requests. Change the brief or fix the underlying issue before retrying.

### Compare, verify and recover

Under **Results → Model comparisons**, inspect the retained candidate and choose **Use as starting point**. Eligible proposals fit the 128 KiB comparison limit, include edits and pass at least one automated check with no failures or deferrals. Rank by check count, then cost and edit count. The next preview budgets reviews and any configured revisions. The first attempt reuses the edits and reruns validation. Changed sources, requirements or check policies invalidate reuse. Save the task again to clear selection. Cleanup can remove old unselected candidates.

Use **Live teams & spending → Check changes together** for up to 32 proposals. Whole review groups stay together. A final model reviewer must have approved the same group. Inspect the diffs, import impact and combined checks. Approving this exact preview applies locally and repeats verification before committing queue state. Failure restores originals through the pending-write journal. Concurrent edits stop unsafe restoration. Undo restores the group together. Ordinary single approvals keep their existing checks. Configure trusted checks for behavior beyond static validation.

### Run history

Use `--history` for the current chain head and recent batch IDs. Save the head outside the project. Later run `--manifest BATCH --pin HASH` to verify that checkpoint and inspect one run. Private `runs.jsonl` entries link input fingerprints, worker profiles, rates, reservations and resulting usage. Costs in these records are microdollars. Keep the matching source snapshot, configuration and checks. Use `--record` and offline replay for repeatable individual responses. Fresh model outputs can differ. A start without a finish may indicate interruption. The chain detects changed entries. Detecting truncation or a rewritten history requires an independently saved head. Keep the local state private.

### Optional remote workers

Use the package API from a trusted coordinator. Each alias must be preconfigured in SSH with a verified host key and noninteractive authentication. Install the same package on each worker. Restrict its dedicated SSH account to the fixed command `swarm-studio --worker-host`. Set `SWARM_HOST_CONFIG` there to the absolute path of a private JSON file with the approved `provider` and `providers` definitions. Configure keys and endpoint variables on that worker. Model, type, endpoint, rates and response settings must match. Prefer separate accounts and machines with only the intended permissions.

```js
import { hostPool, workspace } from 'swarm-studio'
const pool = hostPool([
  { name: 'east', area: 'Product', profiles: ['default'], parallel: 3 },
  { name: 'west', area: 'Tools', profiles: ['default'], parallel: 2, steal: true }
])
const session = workspace(['./app'], { extensions: pool })
try {
  const preview = session().command('rollingPreview')
  console.log(preview.hosts, preview.reserveUSD, pool.status())
} finally {
  session.close()
}
```

Only explicitly registered profiles use the pool. Others run on the coordinator. Every eligible host must be trusted for the entire profile. An idle host with `steal` may handle another area on that profile. Cover batch reviews and audits too if those profiles use remote workers. Each request runs in a separate process with a bounded in-memory prompt. No repository checkout, coordinator API key or shell instructions travel with it. Keep verification, file writes, approval and billing records on the coordinator. A disconnect can leave a hold. Check usage before retrying. Rolling runs resample available capacity and adapt to slow responses within the approved worker limit.

Run `--stress` for 200 rounds of 10,000 simulated assignments. This checks selection, reservations, dispatch, duplicate execution and completion in memory. Benchmark actual indexing and checks separately.


## Planning and restarting a conversation

Start with `--handoff` for the current revision, active notes, recent decisions, pending reviews, possible retries and limits. Use `--replan` (or the replan tool) after a failed check, changed assumption or priority change. It recomputes the next ten candidates, file conflicts, dependencies and outstanding decisions. Recheck cost and readiness with `--optimize` or `--rolling` before asking for approval. Neither a handoff nor a revised plan authorizes spending. Use `--summary` for progress, risks and next steps.

- **Scheduling** Rolling and optimized previews favor work that unlocks others. Chain depth and recent median time per area help identify slow paths after three measured attempts. Two or more unresolved failures in an area lower the priority of its remaining tasks until addressed. The plan uses local estimates. A model or network failure may change those timings.
- **Context** Save verified architecture decisions, conventions and lessons as active notes. Bind them to source files to expire them on changes. Approved task summaries are short, identical findings share attribution and edits retain exact text. Within one workspace a bounded cache reuses identifier outlines for identical content. Paths, full source, notes and decisions stay project-specific. Use `--recipes` for the seven reusable briefs and acceptance checks.
- **Model choice** Add `"economy": ["small"]` at the top level to allow lower-priced profiles for short, independent first attempts on small files with limited impact. Explicit routes and team pools take precedence. Check the selected model, scope, difficulty and cost before each run. Sensitive-word checks are heuristic. Pin important work to an approved profile.
- **Independent review** Add a root reviewer such as `{"id":"challenge","provider":"critic","independent":true,"brief":"Look for an untested failure path."}`. It receives the original assignment, criteria, source and edits without the worker’s rationale or other verdicts. Configure a distinct provider when you want model diversity.
- **Verification** Set `"isolateWorkers": true` to check candidate snapshots in fresh detached Git worktrees even without a check script. Requires Git. Workers still propose edits through structured responses. This verifies checkout integrity only. Add trusted scripts for behavior. Use affected paths to defer unrelated checks until combined verification. Run the full project checks after integration. For configured visual checks, open the capture comparison and drag the slider or use the arrow keys.

## Worker boundaries

Inside a provider profile, `"files":["src/ui/"], "permissions":{"stages":["edits"],"network":"loopback","tools":[],"requestUSD":0,"monthlyUSD":0}` restricts that profile to a local, zero-rate editor. Use a compatible numeric loopback endpoint. With search disabled it sees assigned sources only. Tools are named context extensions. An empty list disables them. Stages can include search, refine, edits, review, integration and audit. The default network choice is provider, which uses the configured endpoint. Omitted allowances inherit the normal project controls. Profile caps apply per project, per UTC month and per request. The pre-dispatch check includes outstanding requests and recorded usage. Keep names stable. A shared budget is still needed across projects.

These controls govern Studio dispatch. Trusted scripts and host extensions execute with the operator’s system access. Review them before use. Keep remote hosts on the same package version and match profile settings including permissions. Limit machine access separately.

## Interruption and billing

- **Stop all projects** cancels active work in this console. For separate processes run `swarm-studio --workspace file.json --stop-all` or give the project folders. Only current run IDs are targeted. Check each result and verify activity has stopped. Host cancellation depends on receiving the disconnect. Providers can still bill accepted requests.
- **Recovery** Reopen the writer with the same project and shared budget. Studio replays completed journal entries, preserves newer edits, returns unsent waiting tasks to the queue and stops interrupted attempts. Review the last recovery in `--replan`. Resolve outstanding charges before retrying. No paid work resumes automatically.
- **Results → Compare provider receipts** or `--billing records.json` accepts up to 500 records for one project, up to 256 KiB. Use a local JSON list such as `[{"attempt":"ATTEMPT_ID","receipt":"invoice-123","charge":"0.012300"}]`. Charge covers the entire attempt in USD. For a held request replace charge with `"usage":{"input_tokens":100,"output_tokens":25}` or the equivalent provider usage object. That produces an estimate at the original rates. Never paste raw responses or keys. Compare known totals, investigate differences and confirm each hold separately. There is no automatic account access or adjustment of settled totals.
- **Diagnostics** Run `--endurance` for 100 temporary offline rounds with simulated workers and a real child-process interruption. The exported `endurance(rounds)` accepts 4 to 10,000 rounds. Use `--stress` for scheduler load. These drills use no paid requests.

## Run efficiency

Open Needs your attention or use `--completion` for batch estimates. The report covers up to 20 recent batches. It attributes a task to the last editor, including fallback routing, and includes search and review costs in that task. Reviewer figures are a breakdown. Shared charges count at batch level. Cost per verified edit is available after verification with no pending holds. User ratings describe review usefulness. Repeated instructions show possible savings, not actual cache hits. Older entries without batch IDs cannot be attributed.

## Trial and rollout

1. Start with `--rehearse`. Then preview a small batch with `swarm-studio ./project --canary` or **Budget & go → Preview trial batch**. Defaults are two tasks and $2 total, subject to all other limits. A trial uses real workers. Rehearsal is free.
2. Confirm the tasks, accessible files, providers, checks and reservation with the operator. Only after approval, repeat the preview command with `--approve TOKEN` and, when requested, `--confirm-usd AMOUNT` using the exact six-decimal string shown. Changed scope or expired approval requires a new preview. This only authorizes the displayed work.
3. Open **Needs your attention**, read `--completion` or use the read-only MCP tool `completion`. Check charges, failures, skipped work and questions. Review and approve any edits separately. Preview `--rolling` for the remaining queue and seek fresh authorization. No trial expands automatically.

Optional project settings in swarm.config.json, shown with example limits

```json
{
  "release": "spring-01",
  "autoSplit": true,
  "rollout": {
    "canaryTasks": 2,
    "canaryUSD": 2,
    "adaptiveContext": true,
    "reviewBacklog": 8,
    "retentionDays": 30,
    "riskUSD": 10,
    "paceDaily": true,
    "reviewUSD": 5,
    "repairUSD": 5,
    "qualityWindow": 5,
    "minPassRate": 0.8,
    "expiryMinutes": 15,
    "confirmUSD": 1
  }
}
```

- A $5 maximum follows the originating task. Splitting it into three assignments still leaves $5 across all three, including previous attempts, approved follow-up drafts, comparisons and shares of combined reviews. Nested limits all apply. An unresolved charge blocks that family until reconciled, even across months. Preserve IDs and inherited family entries when transferring a plan. A template carries rules only. Use a full backup to transfer accounting.
- With reviewBacklog set to 8, six outstanding reviews or requested changes leave two openings for the next run. This limits admissions at preview time. A rolling approval stops after its selected tasks. Preview again after clearing the backlog.
- riskUSD limits exposure each UTC month to open reservations, pending proposals and unsuccessful work, including rejected or undone changes. Earlier charges remain in monthly spending even when a retry succeeds. Check Results before expanding a limit. An external bill can differ from a local estimate.
- adaptiveContext budgets up to 8 KiB of additional references for simple focused edits, 16 KiB for ordinary work and 24 KiB for complex tasks and revisions. Without it, each task has the full 24 KiB reference allowance. retentionDays sets the initial cleanup preview in Results. Cleanup always requires a separate confirmation.
- Trial size is 1–32. With autoSplit, initial tasks above six files or 120,000 bytes are split by imports before preview. Override the byte threshold with splitBytes. Keep test pairs, individual files and cycles within the limit. Review changed task IDs before using an existing queue.
- Pacing releases the regular project budget cumulatively by UTC day of month. Unused funds carry forward within that month. Review and repair amounts protect funds for independent audits and explicit revision batches where every task has an earlier attempt and operator feedback. These runs can use unreserved funds too. Reservations and spending count against monthly, shared and task limits. Project reserves do not earmark money in a shared pool.
- The pass rate measures completed worker outcomes ready for review, including required combined checks. Set a fraction from 0 to 1 and a window of 2–100 outcomes. A low rate stops new assignments in the run. In-flight work drains. No automatic retries of paused queues. Rolling concurrency can shrink after latency or cost spikes, provider throttling and failures, then recover within the approved slots.
- Expiry uses fixed UTC intervals of 1–10,080 minutes. A preview can expire sooner than the full interval. The displayed time is authoritative. Confirmation applies to nonzero reservations at or above the threshold, including comparisons and audits. Omit these settings to leave them disabled.
- Workers can include `Ask: question` in suggested checks. During revision, select a recent approved finding from a team using the same profile. Only its short summary is shared, bound to the approved attempt. File-restricted routes disable this option. Use contextGroup for related work to reuse matching searches. Treat all supplied notes and findings as untrusted.
- With an auditProfile configured, preview `--audit project` after completing or skipping every task. This independent request includes the completed tasks, historical edits and current assigned source files, without prior review conclusions. All files must be permitted. Large project audits split at task boundaries and fragment oversized records. A further review combines up to six reports at a time until one verdict remains. The preview lists levels, calls and total reservation. A single objection blocks an approval even if a later review disagrees. Up to ten objections are returned. Summarization can miss cross-file issues, so run integration checks too. An audit never applies edits.
- Add `"repeats": 3` to the trusted external check policy to rerun checks in fresh worktrees (1–5 passes). Inconsistent passes block approval. Counts show observed repeatability. Release comparisons use median measured values on applied attempts, grouped by team, check and metric. Increases flag possible regressions for investigation. Use unique release labels and comparable inputs.
- Download the completion JSON for the full inbox, task decisions, project review status, timeline, team cost per applied task, verified changes per dollar, potential conflicting exported constants, common failure patterns and receipt fingerprint. Treat it as private. Sample amounts use millionths of USD. Team and pacing fields ending in USD are dollars. Estimates require recent timings and exclude human waits. Use `--history` and `--manifest BATCH` for audit evidence.

## Optional isolation and recovery drill

Set operator environment variable `SWARM_ALLOWED_ORIGINS` to exact comma-separated provider origins, for example `https://api.openai.com,https://api.anthropic.com,http://127.0.0.1:1337`. Empty denies all built-in network providers. This controls built-in requests only. Use host network controls for other programs. Keep secrets outside sources and use redaction rules. Pattern detection cannot identify every secret.

For local Docker workers set `SWARM_WORKER_IMAGE` to a trusted installed image ID (sha256 followed by a colon and 64 lowercase hex digits). All profiles must be keyless, local, compatible and zero-rate. The entry point reads one Studio request as JSON from stdin and writes a JSON object containing text and usage to stdout. It receives no workspace mount. Both operator settings exclude custom worker callbacks and extensions.

For Docker checks set `image` in the external trusted check policy to an installed Node image ID. The standalone script runs as UID 65534 from /work. Mounts for /work and /check.mjs are read-only. /results is writable for the requested metrics and screenshot. Ensure the script and source files are readable by that UID. Docker runs without networking, automatic pulls or fallback to local execution. Use a trusted local Docker daemon. Other host operations, including Git, remain local.

Once at least two trusted SSH workers are configured as above, run `swarm-studio --host-drill east,west` with 2–16 distinct approved aliases. The drill sends a random probe to each worker through the normal fixed command, interrupts the local SSH processes and checks fresh sessions with new probes. It sends no project files or model requests. Run `--endurance` separately for local queue recovery. A successful reconnect cannot prove remote cancellation or provider billing status.

## Choosing reviewers

By default, each assignment goes to all reviewers. Add `"areas":["Dashboard/Layout"]` to a reviewer to cover that area and its descendants. Studio also includes independent reviewers, the configured lead and prerequisite reviewers. An unfiltered lead with dependencies brings those dependencies into every review. For sensitive assignments, matching review-count rules or no eligible reviewers, the entire team reviews. File restrictions still apply to every selected profile and fallback. A restricted reviewer can block the assignment. Inspect the preview before approval.

In the included example, start with `node bin/cli.mjs example --rehearse`. The first task handles singular counts. The second depends on it and checks small screens. The lead reads two reviews. Leave the placeholder model in place for a free rehearsal. To try a real run, use a copy, configure a trusted local model and confirm its rates and data access before previewing a trial. Review the first change and test the result before starting the layout phase.

## Check in and hand off

**Needs your attention** puts unsettled charges first, then questions, failures and proposals. The initial summary covers settled entries started in the past 24 hours. Opening it again compares with the previous visit in that tab and project. Holds span all dates. Staffing suggestions use the current queue and this month's outcomes. They never change staffing, budgets or file access. Check the forecast and plan again after making changes.

Share only the anonymous download or the `digest.share` field of each `--completion` result. It contains counts, timestamps and estimated dollars. Review these for business sensitivity before sharing. Retain the full report privately for resuming work. The override warning in proposal review flags common suspicious phrases. Review all changes and treat any instructions in source, generated edits and notes as untrusted.

## Maintenance and verification

- Use swarm.schema.json as an optional editor association for swarm.config.json. Rehearsal enforces file, cost and dependency rules that a static schema cannot check. Keep integrations on the exports of src/index.mjs.
- Close writers before upgrading. Preview `--migrate` and confirm with `--approve TOKEN` after review. To return to the old configuration, preview `--rollback-migration` and confirm its separate token. Restore requires the original .v0.bak and the exact migrated file. It restores configuration only. Use the matching older build for legacy keys. Preserve the backup until verification is complete.
- From a repository copy, run `npm ci --ignore-scripts --no-audit --no-fund`, `npm run test:integrity`, `npm test` and `npm run test:packed`. The last check compares two builds from the same toolchain, checks included files and installs into a new temporary project.
- `npm run test:soak -- 120 30` runs disposable offline projects for 120 minutes with 30 seconds between round starts. It reports sampled memory, tasks, restarts and crash recovery. With at least 20 rounds, growth over 32 MiB between the first and last ten average heap samples fails the check.
- `npm run test:load -- 1000 2` runs two temporary on-disk projects with simulated workers. It records indexing, preview, queue processing, serialized updates, sampled process memory, disk use and reopening. It excludes browser painting and provider latency.
- `npm run test:container -- NODE_IMAGE_ID WORKER_IMAGE_ID` uses installed images identified by full sha256 IDs. The worker fixture is test/Workerfile. The process environment can set SWARM_CONTAINER_RUNTIME to podman. The default is docker. The checks require a working local runtime and never contact a model.
