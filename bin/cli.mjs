#!/usr/bin/env node
import { main, fail } from '../src/cli.mjs';
try {
  main();
} catch (error) {
  fail(error);
}
