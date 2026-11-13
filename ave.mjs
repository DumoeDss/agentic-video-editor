#!/usr/bin/env node
// Entry point: `ave <command> …` after `npm link` (or `npm install -g .`) in this folder, or `node ave.mjs
// <command> …` without installing (run from anywhere; paths are resolved against the current folder).
// Node >= 22.18 strips TypeScript types natively, so there is no build step.

// Plain JavaScript up to here, so that an old Node or a checkout without `npm install` gets a sentence
// saying what to do instead of a stack trace.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`ave needs Node.js 22.18 or newer (it runs its TypeScript sources directly); this is Node ${process.versions.node}.`);
  console.error('Install a current Node.js from https://nodejs.org/ and run the command again.');
  process.exit(3);
}
try {
  await import('./src/cli/main.ts');
} catch (e) {
  const m = /Cannot find (?:package|module) '([^']+)'/.exec(String(e?.message ?? e));
  if (e?.code === 'ERR_MODULE_NOT_FOUND' && m && !m[1].startsWith('.') && !/[\\/]src[\\/]/.test(m[1])) {
    const dir = new URL('.', import.meta.url);
    console.error(`ave's npm packages are not installed (missing: ${m[1]}).`);
    console.error(`Run "npm install" in ${decodeURIComponent(dir.pathname.replace(/^\/([A-Za-z]:)/, '$1'))} and run the command again; then "ave doctor" checks the rest (ffmpeg, Chrome/Edge, disk space).`);
    process.exit(3);
  }
  throw e;
}
