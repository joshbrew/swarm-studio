import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from './proposals.mjs';
import { studioDefaults } from './studio-defaults.mjs';

const base = fileURLToPath(new URL('../', import.meta.url));
const paths = {
  instructions: join(base, 'AGENTS.md'),
  guide: join(base, 'GUIDE.md'),
  schema: join(base, 'swarm.schema.json'),
  example: join(base, 'example', 'swarm.config.json'),
  skill: join(base, 'skills', 'swarm-studio'),
};

function guide(section) {
  const content = readFileSync(paths.guide, 'utf8').replaceAll('\r', '');
  const headers = [...content.matchAll(/^#{2,3} (.+)$/gm)];
  if (!section) return headers.map((m) => m[1]).join('\n');
  const i = headers.findIndex((m) => m[1].toLowerCase() === section.trim().toLowerCase());
  check(i >= 0, 'Unknown section. Run swarm-studio --guide for section names.');
  return content.slice(headers[i].index, headers[i + 1]?.index).trimEnd();
}

function installSkill() {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  check(isAbsolute(home), 'Use an absolute CODEX_HOME path.');
  const parent = join(home, 'skills'),
    dest = join(parent, 'swarm-studio');
  const files = ['SKILL.md', 'agents/openai.yaml'].map((f) => [f, readFileSync(join(paths.skill, f))]);
  if (existsSync(dest)) {
    const same = files.every(
      ([f, bytes]) => existsSync(join(dest, f)) && readFileSync(join(dest, f)).equals(bytes),
    );
    check(
      same,
      'An existing swarm-studio skill differs. Compare it with the copy in --paths before updating.',
    );
    return 'Swarm Studio skill is already installed.';
  }
  mkdirSync(parent, { recursive: true });
  mkdirSync(dest);
  mkdirSync(join(dest, 'agents'));
  for (const [f, bytes] of files) writeFileSync(join(dest, f), bytes, { flag: 'wx' });
  return 'Installed Swarm Studio in ' + dest + '. Start a new Codex chat and say “Let’s use the swarm.”';
}

// Standalone commands never load a project's configuration, queue, or env file.
export function assistantCommand(args) {
  const [command, section] = args;
  if (command === '--defaults' || command === '--set-defaults') {
    check(args.length === (command === '--defaults' ? 1 : 2), 'Use --defaults or --set-defaults FLAGS separately.');
    console.log(JSON.stringify(studioDefaults(section)));
    return true;
  }
  if (!['--instructions', '--guide', '--paths', '--install-skill'].includes(command)) return false;
  check(
    args.length === 1 || (command === '--guide' && args.length === 2 && !section.startsWith('-')),
    'Run assistant commands separately.',
  );
  switch (command) {
    case '--instructions':
      console.log(readFileSync(paths.instructions, 'utf8').trimEnd());
      break;
    case '--guide':
      console.log(guide(section));
      break;
    case '--paths':
      console.log(JSON.stringify(paths));
      break;
    case '--install-skill':
      console.log(installSkill());
      break;
  }
  return true;
}
