#!/usr/bin/env node
// Entry point: `node ave.mjs <command> ...` (run from anywhere; paths are resolved against the cwd).
// Node >= 22.18 strips TypeScript types natively, so there is no build step.
import './src/cli/main.ts';
