export class KitError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'KitError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function makeResult(command, { dryRun = false } = {}) {
  return {
    schemaVersion: 1,
    command,
    status: 'ok',
    dryRun,
    items: [],
    changes: [],
    warnings: [],
    todo: [],
  };
}

export function exitCodeFor(status) {
  return ({ ok: 0, error: 1, missing: 2, conflict: 3 })[status] ?? 1;
}

export function emit(result, { json = false, stdout = process.stdout } = {}) {
  if (json) {
    stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  const label = result.status === 'ok' ? 'OK' : result.status.toUpperCase();
  stdout.write(`${label}: ${result.error?.message ?? result.command}\n`);
  for (const warning of result.warnings) stdout.write(`Warning: ${warning}\n`);
  for (const todo of result.todo) stdout.write(`Todo: ${todo.message}\n`);
}
