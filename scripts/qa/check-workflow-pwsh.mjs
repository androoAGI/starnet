#!/usr/bin/env node
/* scripts/qa/check-workflow-pwsh.mjs — parse every `shell: pwsh` run block of a GitHub workflow with the REAL PowerShell
 * parser (System.Management.Automation.Language.Parser), without running any of it.
 *
 * WHY: run 46944993923 (the first installed journey) died before the driver started, on a syntax error in the workflow
 * step itself: `"... (exit $LASTEXITCODE: 1 = FAIL ...)"` — inside a double-quoted string PowerShell reads `$name:` as a
 * scoped variable. A hosted run costs a push, a dispatch and Andrew's go; a parse costs a second, here.
 *
 *   node scripts/qa/check-workflow-pwsh.mjs .github/workflows/t0-clean-install-proof.yml [more.yml ...]
 *   exit 0 = every block parses · 1 = at least one parse error · 2 = no PowerShell on this machine
 *
 * It uses `pwsh` (PowerShell 7, what the hosted runners use) when it is on PATH, else Windows PowerShell 5.1. The engine
 * and version it used are in the result: a 5.1 parse is not a 7 parse, and the report must say which one ran.
 * `${{ ... }}` expressions are replaced by a plain word first, as the runner substitutes them before PowerShell sees them.
 * NO NEW DEPS: node built-ins only; the workflow is read as text (the repo ships no YAML parser).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Every `run: |` block of a step whose shell is pwsh: [{ job, step, line, text }]. Text-based: indentation decides. */
export function extractPwshBlocks(yamlText) {
  const lines = String(yamlText).replace(/\r\n/g, '\n').split('\n');
  const indentOf = (l) => l.length - l.trimStart().length;
  const blocks = [];
  let job = '', inJobs = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
    if (inJobs && /^  [A-Za-z0-9_-]+:\s*$/.test(l)) { job = l.trim().slice(0, -1); continue; }
    const m = /^(\s*)run: [|>][+-]?\s*$/.exec(l);
    if (!m) continue;
    const base = m[1].length;
    // the step this run belongs to: back to its "- " line, forward to the next step at that indent
    let start = i; while (start > 0 && !(lines[start].trimStart().startsWith('- ') && indentOf(lines[start]) < base)) start--;
    const stepIndent = indentOf(lines[start]);
    let end = i + 1; while (end < lines.length && !(lines[end].trim() && indentOf(lines[end]) <= stepIndent)) end++;
    const stepLines = lines.slice(start, end);
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '') { body.push(''); continue; }
      if (indentOf(lines[j]) <= base) break;
      body.push(lines[j]);
    }
    while (body.length && body[body.length - 1] === '') body.pop();
    const cut = Math.min(...body.filter((b) => b.trim()).map(indentOf));
    const shell = (stepLines.map((s) => /^\s*shell:\s*(\S+)/.exec(s)).find(Boolean) || [])[1] || '';
    const name = (stepLines.map((s) => /^\s*(?:- )?name:\s*(.+)$/.exec(s)).find(Boolean) || [])[1] || '(unnamed step)';
    if (shell !== 'pwsh' && shell !== 'powershell') continue;
    blocks.push({ job, step: name.replace(/^["']|["']$/g, ''), line: i + 1, text: body.map((b) => b.slice(cut)).join('\n').replace(/\$\{\{[^}]*\}\}/g, 'EXPR') });
  }
  return blocks;
}

/** Which PowerShell can parse here: PowerShell 7 first (the hosted runners' own), else Windows PowerShell. null = none. */
export function findPowerShell() {
  for (const exe of ['pwsh', 'powershell.exe']) {
    const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0 && String(r.stdout).trim()) return { exe, version: String(r.stdout).trim() };
  }
  return null;
}

const PARSER_PS1 = [
  'param([string]$In, [string]$Out)',
  '$ErrorActionPreference = "Stop"',
  '$blocks = Get-Content -LiteralPath $In -Raw -Encoding UTF8 | ConvertFrom-Json',
  '$result = @()',
  'foreach ($b in $blocks) {',
  '  $tokens = $null; $errors = $null',
  '  [void][System.Management.Automation.Language.Parser]::ParseInput([string]$b.text, [ref]$tokens, [ref]$errors)',
  '  $list = @()',
  '  foreach ($e in $errors) { $list += [pscustomobject]@{ line = $e.Extent.StartLineNumber; text = [string]$e.Extent.Text; message = [string]$e.Message } }',
  '  $result += [pscustomobject]@{ index = $b.index; errors = $list }',
  '}',
  'ConvertTo-Json -InputObject @($result) -Depth 5 | Out-File -LiteralPath $Out -Encoding utf8',
].join('\r\n');

/** Parse each block's text. Returns { engine, blocks: [{...block, errors: [{line,text,message}]}] }; throws if no PowerShell. */
export function parseBlocks(blocks, engine = findPowerShell()) {
  if (!engine) throw new Error('no PowerShell (pwsh or powershell.exe) on this machine');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-pwsh-parse-'));
  try {
    const script = path.join(dir, 'parse.ps1'), input = path.join(dir, 'in.json'), output = path.join(dir, 'out.json');
    fs.writeFileSync(script, PARSER_PS1, 'ascii');
    fs.writeFileSync(input, JSON.stringify(blocks.map((b, index) => ({ index, text: b.text }))), 'utf8');
    const r = spawnSync(engine.exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-In', input, '-Out', output], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error('the parser script failed (' + r.status + '): ' + String(r.stderr || r.stdout).trim().slice(0, 600));
    const raw = fs.readFileSync(output, 'utf8').replace(/^﻿/, '');
    const parsed = JSON.parse(raw);
    const byIndex = new Map((Array.isArray(parsed) ? parsed : [parsed]).map((p) => [p.index, p]));
    return { engine, blocks: blocks.map((b, index) => { const e = byIndex.get(index); if (!e) throw new Error('block ' + index + ' was not parsed'); const errs = e.errors == null ? [] : (Array.isArray(e.errors) ? e.errors : [e.errors]); return Object.assign({}, b, { errors: errs }); }) };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp */ } }
}

function main() {
  const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!files.length) { console.error('usage: node scripts/qa/check-workflow-pwsh.mjs <workflow.yml> [...]'); process.exit(2); }
  const engine = findPowerShell();
  if (!engine) { console.error('check-workflow-pwsh: no PowerShell on this machine; nothing was parsed'); process.exit(2); }
  console.log('parser: ' + engine.exe + ' ' + engine.version + (engine.exe === 'pwsh' ? '' : ' (Windows PowerShell, NOT the PowerShell 7 the hosted runners use)'));
  let bad = 0, total = 0;
  for (const file of files) {
    const res = parseBlocks(extractPwshBlocks(fs.readFileSync(file, 'utf8')), engine);
    for (const b of res.blocks) {
      total++;
      console.log((b.errors.length ? 'PARSE ERROR ' : 'ok          ') + path.basename(file) + ':' + b.line + ' [' + b.job + '] ' + b.step + ' (' + b.text.split('\n').length + ' lines)');
      for (const e of b.errors) { bad++; console.log('    block line ' + e.line + ': ' + e.message + '  <<' + e.text + '>>'); }
    }
  }
  console.log(total + ' pwsh block(s), ' + bad + ' parse error(s)');
  process.exit(bad ? 1 : 0);
}

const INVOKED_DIRECTLY = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (INVOKED_DIRECTLY) main();
