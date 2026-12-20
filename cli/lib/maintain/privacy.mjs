import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateHome } from '../paths.mjs';

export function readPrivateTerms(env = process.env) {
  try {
    return readFileSync(join(stateHome(env), 'private-terms.txt'), 'utf8').split(/\r?\n/).map((term) => term.trim()).filter(Boolean);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function scanPrivate(files, { terms = [] } = {}) {
  const findings = [];
  for (const { path, content } of files) {
    const buffer = Buffer.from(content);
    if (buffer.includes(0)) continue;
    buffer.toString('utf8').split(/\r?\n/).forEach((line, index) => {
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
      if (terms.some((term) => term && line.toLowerCase().includes(term.toLowerCase()))) found.push('private-term');
      for (const rule of new Set(found)) findings.push({ path, line: index + 1, rule });
    });
  }
  return findings;
}
