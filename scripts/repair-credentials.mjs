#!/usr/bin/env node
/**
 * Repair legacy DshDataCat credential keys before the Harness starts.
 *
 * Older DshDataCat releases used dshcat/<raw source UUID>. A UUID beginning
 * with a digit violates the current credential-key grammar
 * (^[a-z][a-z0-9-]*$), which prevents the credentials provider from activating.
 * This script only rewrites the key lines; it never prints or changes secrets.
 */

import { copyFile, chmod, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

function dshHome() {
  const configured = process.env.DSH_HOME;
  if (typeof configured === 'string' && configured.trim() !== '') return path.resolve(configured);
  return path.join(os.homedir(), '.dsh');
}

function safeId(raw) {
  const value = String(raw || '').toLowerCase();
  if (/^[a-z][a-z0-9-]*$/.test(value)) return value;
  const cleaned = value
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return `d-${cleaned || 'source'}`;
}

const file = path.join(dshHome(), '.credentials.yaml');
let text;
try {
  text = await readFile(file, 'utf8');
} catch (error) {
  if (error?.code === 'ENOENT') {
    console.log(`No credentials file found at ${file}; nothing to repair.`);
    process.exit(0);
  }
  throw error;
}

const pattern = /^(\s*)dshcat\/([^\s:#]+):(\s*)$/gm;
const existing = new Set([...text.matchAll(pattern)].map(match => match[2]));
const stamp = Date.now().toString(36);
let changed = 0;
const repaired = text.replace(pattern, (line, indent, rawId, trailing) => {
  const id = safeId(rawId);
  if (id === rawId) return line;
  let target = id;
  if (existing.has(target)) {
    target = `recovered-${id}-${stamp}-${changed}`;
    while (existing.has(target)) target = `recovered-${id}-${stamp}-${changed}-${Math.random().toString(36).slice(2, 6)}`;
    console.warn(`dshcat/${rawId}: target dshcat/${id} already exists; preserving under dshcat/${target}`);
  }
  existing.add(target);
  changed++;
  return `${indent}dshcat/${target}:${trailing}`;
});

if (changed === 0) {
  console.log('No invalid dshcat credential keys found.');
  process.exit(0);
}

const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
await copyFile(file, backup);
await writeFile(file, repaired, 'utf8');
try {
  await chmod(file, 0o600);
} catch {
  // Windows does not implement POSIX modes.
}

console.log(`Repaired ${changed} dshcat credential key(s).`);
console.log(`Backup: ${backup}`);
console.log('Restart DeepSeek Harness after verifying the backup.');
