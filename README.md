# Swarm Studio

Helps your coding assistant spin up OpenAI, Claude, or other types of swarms for task completion, runs off API credits rather than your weekly usage, while you can command it from your desktop client off your subscription. OpenAI gives API credits with subscriptions so this was a way for me to use them up.

## Start with your assistant

**Paste this into your coding chat from the project you want to work on.**

> Let’s use the swarm. Use Swarm Studio for the work we discussed. Run `swarm-studio --instructions` and follow it. If it isn’t installed, read the README in the copy I shared and use its install steps. Reuse my existing settings. Ask only for missing goals or spending limits. Plan the tasks and reviewers, run a free rehearsal and show me who can read what, the maximum reservation and any blockers. Wait for approval before spending money or applying changes.

Once installed, just say **“Let’s use the swarm.”** You can also ask **“How much have we spent?”**, **“Show me the changes”** or **“Pause the swarm.”**

## Install once, run anywhere

Use Node.js 22.12 or later and npm. From this repository or the extracted source ZIP run

```sh
npm install --global --ignore-scripts --install-links .
swarm-studio --doctor
```

If you have the packaged archive, run `npm install --global --ignore-scripts ./swarm-studio-1.0.0.tgz` instead of installing from the folder. Use the copy you trust. On Windows, use `swarm-studio.cmd` if PowerShell blocks the launcher.

**Optional for Codex** — Run `swarm-studio --install-skill` once, then start a new chat. It adds the bundled `$swarm-studio` skill to your Codex skills folder and leaves existing customizations alone. Other assistants can use the same CLI instructions directly.

## AI assistants start here

Run these commands in the target project, which can be anywhere on the computer.

```sh
swarm-studio --instructions
swarm-studio . --onboard
```

1. **Resume or initialize.** For an existing project, run `swarm-studio . --brief`. For a new one, use `swarm-studio . --init` and tailor the configuration. Find the example and schema with `swarm-studio --paths`.
2. **Plan within budget.** Confirm the shared monthly total, project allowance and per-task cap. Use disjoint edits, explicit references and independent review where useful. Ask for keys through **Settings** or an environment file. Keep secrets out of chat.
3. **Rehearse for free.** Run `swarm-studio . --rehearse`. Open the local console with `swarm-studio-desktop .`. Use **Budget & go → Preview trial batch** to check the exact scope and reservation.
4. **Wait for approval.** Paid work requires approval of that preview. Check **Needs your attention** for results and costs. Test the changes and get separate approval before applying or publishing.

## Keys and further help

**Settings → Provider profile → Save settings** remembers a key for this project and endpoint. Windows uses account protection. On macOS and Linux the private file is unencrypted. Uncheck **Save on this computer** for one session. **Forget saved key** removes that copy. Headless jobs use environment keys.

Use `swarm-studio --guide` to list topics and `swarm-studio --guide "Trial and rollout"` to read one. See [AGENTS.md](AGENTS.md) for the assistant workflow and [GUIDE.md](GUIDE.md) for multiple projects, provider setup, review teams, shared budgets and recovery.


### Contributing

If the code makes you go "oh my god what kind of idiot would ever implement something this fucking dumb. I can't believe the state of modern developers and their vibe coded trash, back in my day..." ... make a suggestion or a pull request! Thank you!

MIT License