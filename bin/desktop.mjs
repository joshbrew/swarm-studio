#!/usr/bin/env node
import { main, fail } from '../src/cli.mjs';
try {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h'))
    console.log(
      'swarm-studio-desktop [project ...] [--env-file path] [--workspace file] [--budget-file path]\nOpens the local console. Use Ctrl+C in this window to close it.',
    );
  else main([...args, '--open', '--port', '0']);
} catch (error) {
  fail(error);
}
