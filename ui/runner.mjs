import { spawn as spawnChild } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { KitError } from '../cli/lib/result.mjs';

const logLimit = 1024 * 1024;
const finishedLimit = 20;

export function createRunner({ spawn = spawnChild } = {}) {
  const jobs = new Map();
  const running = new Map();
  const finished = [];

  function start({ id, cmd, args, cwd, env }) {
    const key = JSON.stringify([cwd, id]);
    if (running.has(key)) throw new KitError('conflict', 'already-running', 'This tool already has a running installation');
    const jobId = randomUUID();
    const job = { jobId, events: [], bytes: 0, exit: null, listeners: new Set(), child: null };
    jobs.set(jobId, job);
    running.set(key, jobId);
    const publish = (event, data) => {
      for (const listener of [...job.listeners]) listener(event, data);
    };
    const output = (stream, chunk) => {
      if (job.exit) return;
      const data = { stream, text: String(chunk) };
      publish('data', data);
      let text = data.text;
      while (Buffer.byteLength(JSON.stringify({ stream, text })) > logLimit) text = text.slice(Math.ceil(text.length / 2));
      const buffered = { stream, text };
      const bytes = Buffer.byteLength(JSON.stringify(buffered));
      job.events.push({ data: buffered, bytes });
      job.bytes += bytes;
      while (job.bytes > logLimit) job.bytes -= job.events.shift().bytes;
    };
    const finish = (code, signal) => {
      if (job.exit) return;
      job.exit = { code, signal };
      running.delete(key);
      publish('exit', job.exit);
      job.listeners.clear();
      job.child = null;
      finished.push(jobId);
      while (finished.length > finishedLimit) jobs.delete(finished.shift());
    };
    try {
      const child = spawn(cmd, args, { shell: false, cwd, env, windowsHide: true });
      job.child = child;
      for (const stream of ['stdout', 'stderr']) {
        child[stream]?.setEncoding('utf8');
        child[stream]?.on('data', (chunk) => output(stream, chunk));
      }
      child.once('error', (error) => output('stderr', `Unable to start installer: ${error.code ?? 'spawn-error'}\n`));
      child.once('close', (code, signal) => finish(code, signal));
    } catch (error) {
      output('stderr', `Unable to start installer: ${error.code ?? 'spawn-error'}\n`);
      finish(null, null);
    }
    return jobId;
  }

  function get(jobId) { return jobs.get(jobId); }

  function subscribe(jobId, listener) {
    const job = get(jobId);
    if (!job) throw new KitError('missing', 'job-not-found', 'Installation job not found');
    for (const { data } of job.events) listener('data', data);
    if (job.exit) listener('exit', job.exit);
    else job.listeners.add(listener);
    return () => job.listeners.delete(listener);
  }

  function stopAll() {
    for (const job of jobs.values()) if (!job.exit && job.child) job.child.kill();
  }

  return { start, get, subscribe, stopAll };
}
