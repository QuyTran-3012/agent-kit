import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function classifySource(input) {
  if (typeof input !== 'string' || !input.trim()) return 'keyword';
  if (/^(?:\/|\.\.?[\\/]|~|[A-Za-z]:[\\/])/.test(input) || existsSync(join(input, 'SKILL.md'))) return 'path';
  if (/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+(?:\/.*)?$/.test(input)
      || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input)) return 'github';
  return 'keyword';
}

export function decideKind({ license } = {}) {
  if (!license || typeof license !== 'string') return 'pending';
  return /^(?:MIT|Apache-2\.0|BSD-[A-Za-z0-9.-]+|ISC|0BSD|CC-BY-4\.0)$/.test(license) ? 'skill' : 'remote-skill';
}
