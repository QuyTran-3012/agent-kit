#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve, relative, sep, isAbsolute } from 'node:path';

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    if (error.status === 0 && typeof error.stdout === 'string') return error.stdout;
    throw error;
  }
}

function parseArgs(args) {
  let mode;
  let termsFile;
  for (let i = 0; i < args.length; i += 1) {
    if (['--all', '--staged'].includes(args[i])) {
      if (mode) fail('Choose one scan mode');
      mode = args[i].slice(2);
    } else if (args[i] === '--range') {
      if (mode || !args[i + 1] || !args[i + 1].includes('..')) fail('Invalid --range');
      mode = 'range';
      i += 1;
      mode += `:${args[i]}`;
    } else if (args[i] === '--terms') {
      if (!args[i + 1]) fail('Missing --terms file');
      termsFile = args[++i];
    } else fail(`Unknown argument: ${args[i]}`);
  }
  return { mode: mode || 'all', termsFile };
}

function globRegex(glob) {
  let source = '^';
  for (let i = 0; i < glob.length; i += 1) {
    if (glob[i] === '*') {
      if (glob[i + 1] === '*') { source += '.*'; i += 1; }
      else source += '[^/]*';
    } else if (glob[i] === '?') source += '[^/]';
    else source += glob[i].replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return new RegExp(`${source}$`);
}

function readTerms(file) {
  if (!file || !existsSync(file)) return [];
  return readFileSync(file, 'utf8').split(/\r?\n/).map((term) => term.trim()).filter(Boolean);
}

function rulesForLine(line, terms) {
  const found = [];
  const email = /[A-Z0-9][A-Z0-9.!#$%&'*+/=?^_`{|}~-]*@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/ig;
  for (const match of line.matchAll(email)) {
    const value = match[0].toLowerCase();
    if (value.endsWith('@users.noreply.github.com') || value.startsWith('noreply@') || value.endsWith('@example.com') || value.endsWith('@example.org') || /\.(?:example|invalid|test|noreply)$/.test(value)) continue;
    found.push('email');
    break;
  }
  if (/\/(?:home|Users)\/(?!<)[^/\s<>]+\//.test(line)) found.push('home-path');
  if (/(?<![A-Za-z0-9])[A-Z]:\\[^\s\\<>]/.test(line)) found.push('windows-drive');
  if (/git@[A-Za-z0-9.-]+-\d+:/.test(line) || /^\s*Host\s+\S+-\d+\s*$/i.test(line)) found.push('ssh-alias');
  if (terms.some((term) => line.toLowerCase().includes(term.toLowerCase()))) found.push('private-term');
  return [...new Set(found)];
}

function addedLines(diff) {
  const result = [];
  let path = null;
  let nextLine = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) { path = line.slice(6); continue; }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    const hunk = /^@@ -(?:\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) { nextLine = Number(hunk[1]); continue; }
    if (!path) continue;
    if (line.startsWith('+')) { result.push({ path, number: nextLine++, text: line.slice(1) }); }
    else if (line.startsWith(' ')) nextLine += 1;
  }
  return result;
}

try {
  const { mode, termsFile } = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  let termsPath = termsFile ? resolve(cwd, termsFile) : resolve(homedir(), '.agent-kit-state/private-terms.txt');
  const terms = readTerms(termsPath);
  const allowPath = resolve(cwd, '.privacy-allow');
  const allows = existsSync(allowPath) ? readFileSync(allowPath, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => {
    const split = line.lastIndexOf(' ');
    if (split < 1) fail(`Invalid .privacy-allow entry`);
    return { pattern: globRegex(line.slice(0, split).replaceAll('\\', '/')), kind: line.slice(split + 1).trim() };
  }) : [];

  const violations = [];
  const report = (item) => {
    const normalizedPath = item.path.replaceAll('\\', '/');
    for (const kind of rulesForLine(item.text, terms)) {
      if (!allows.some((allow) => allow.pattern.test(normalizedPath) && allow.kind === kind)) violations.push(`${normalizedPath}:${item.number}: ${kind}`);
    }
  };

  if (mode === 'all') {
    const paths = git(['ls-files', '-z'], cwd).split('\0').filter(Boolean);
    for (const path of paths) {
      const content = readFileSync(resolve(cwd, path));
      if (content.includes(0)) continue;
      content.toString('utf8').split(/\r?\n/).forEach((text, i) => report({ path, number: i + 1, text }));
    }
  } else {
    const diffArgs = mode === 'staged'
      ? ['-c', 'core.quotePath=false', 'diff', '--cached', '--no-ext-diff', '--no-color', '--unified=0', '--no-renames']
      : ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color', '--unified=0', '--no-renames', mode.slice(6)];
    const diff = git(diffArgs, cwd);
    for (const item of addedLines(diff)) report(item);
  }
  const unique = [...new Set(violations)].sort((a, b) => a.localeCompare(b, 'en'));
  if (unique.length) { process.stdout.write(`${unique.join('\n')}\n`); process.exitCode = 1; }
} catch (error) {
  fail(`privacy scan error: ${error.message}`);
}
