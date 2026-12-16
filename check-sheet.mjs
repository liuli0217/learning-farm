#!/usr/bin/env node
/**
 * check-sheet.mjs — keeps app/MECHANICS.md and app/mechanics.json the same list, and repeats
 * the part of Craft Anything's mechanics check that can be done offline: every value that is
 * not marked estimated must appear as a number literal in app/src/, because the real check
 * scans the code for the numbers the sheet claims.
 *
 * Run with `npm run check`. Exit code 1 on any problem.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = dirname(fileURLToPath(import.meta.url));
const SHEET = join(APP, 'mechanics.json');
const DOC = join(APP, 'MECHANICS.md');

let problems = 0;
const fail = (msg) => {
  problems += 1;
  console.error('  ✗ ' + msg);
};

// --- 1. the sheet is the shape Craft Anything reads -----------------------------------------
const sheet = JSON.parse(readFileSync(SHEET, 'utf8'));
if (sheet.version !== 1) fail(`mechanics.json version is ${sheet.version}, expected 1`);
if (!Array.isArray(sheet.values)) fail('mechanics.json has no values array');

const seen = new Set();
for (const v of sheet.values) {
  if (typeof v.name !== 'string' || v.name.trim() === '') fail(`a value has no name: ${JSON.stringify(v)}`);
  if (seen.has(v.name)) fail(`"${v.name}" appears twice in mechanics.json`);
  seen.add(v.name);
  const t = typeof v.value;
  if (!['number', 'string', 'boolean'].includes(t)) fail(`"${v.name}" has a ${t} value`);
  if (!v.estimated && !String(v.source ?? '').trim()) fail(`"${v.name}" has no source and no estimated:true`);
}

// --- 2. the doc and the sheet are the same list, in the same order ---------------------------
// Only the value tables count: section 10 lists the self-test steps, not numbers.
const md = readFileSync(DOC, 'utf8');
const valueText = md.split(/^## /m).filter((s) => !/^10\./.test(s)).join('\n## ');
const rows = [];
for (const line of valueText.split('\n')) {
  const m = /^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/.exec(line);
  if (!m) continue;
  const name = m[1];
  if (name === 'Name' || name === 'Step' || /^-+$/.test(name.replace(/[:\s]/g, '-'))) continue;
  rows.push({ name, value: m[2] });
}
const docNames = rows.map((r) => r.name);
const jsonNames = sheet.values.map((v) => v.name);
const missing = jsonNames.filter((n) => !docNames.includes(n));
const extra = docNames.filter((n) => !jsonNames.includes(n));
if (missing.length) fail(`in mechanics.json but not MECHANICS.md: ${missing.join(', ')}`);
if (extra.length) fail(`in MECHANICS.md but not mechanics.json: ${extra.join(', ')}`);
if (!missing.length && !extra.length && jsonNames.join('|') !== docNames.join('|')) {
  fail('the two files list the same names in a different order');
}

// --- 3. every non-estimate number appears as a literal in app/, exactly as the real check scans
// Craft Anything's mechanics check walks app/ and skips these folders (case-insensitive), reading
// only files with these extensions. Mirrored here so `npm run check` fails where the real check
// would.
const SKIP = new Set([
  'target', 'node_modules', 'build', 'dist', 'bin', 'obj', 'library', 'temp', 'shots',
  'addons', 'binaries', 'intermediate', 'saved', 'deriveddatacache',
]);
const CODE = new Set([
  '.rs', '.gd', '.cs', '.c', '.cc', '.cpp', '.h', '.hpp', '.js', '.mjs', '.ts', '.py', '.lua',
  '.go', '.java', '.kt', '.swift', '.tres', '.tscn', '.cfg', '.ini', '.toml', '.yaml', '.yml',
  '.json', '.glsl',
]);
const MAX_FILE = 2 * 1024 * 1024;
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP.has(name.toLowerCase())) walk(p);
      continue;
    }
    if (CODE.has(extname(p).toLowerCase()) && name !== 'mechanics.json' && st.size <= MAX_FILE) files.push(p);
  }
};
walk(APP);

const literals = new Set();
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)/g)) literals.add(Number(m[1]));
}
for (const v of sheet.values) {
  if (v.estimated || typeof v.value !== 'number') continue;
  if (!literals.has(Math.abs(v.value))) fail(`"${v.name}" = ${v.value} is not a number literal in src/`);
}

if (problems) {
  console.error(`check-sheet: ${problems} problem(s)`);
  process.exit(1);
}
console.log(
  `check-sheet: ok — ${sheet.values.length} values, MECHANICS.md and mechanics.json agree, ` +
    `${sheet.values.filter((v) => !v.estimated && typeof v.value === 'number').length} numbers ` +
    `all found among ${literals.size} literals in ${files.length} files of app/`,
);
