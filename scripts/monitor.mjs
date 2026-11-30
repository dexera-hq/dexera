import { closeSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { open } from "node:fs/promises";
import { freemem, loadavg } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** A probe slower than this is a stall: an answer normally takes a few milliseconds. */
export const STALL_MS = 2000;
const SAMPLE_MS = 1000;
const GIVE_UP_MS = 60_000;

const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** The share of the last ten seconds something waited for `resource` (Linux only). */
export function pressure(text) {
  return Number(/^some avg10=([\d.]+)/m.exec(text ?? "")?.[1] ?? Number.NaN);
}

/** One line of `/proc/<pid>/stat`; the name in parentheses may itself hold spaces. */
export function parseStat(text) {
  const close = text.lastIndexOf(")");
  const fields = text.slice(close + 2).split(" ");
  return {
    name: text.slice(text.indexOf("(") + 1, close),
    /** R runs, S sleeps, D waits for the disk. */
    state: fields[0],
    group: Number(fields[2]),
    majorFaults: Number(fields[9]),
    cpuTicks: Number(fields[11]) + Number(fields[12]),
  };
}

function processes(groups) {
  let ids;
  try {
    ids = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return undefined;
  }
  return ids.flatMap((id) => {
    const text = read(`/proc/${id}/stat`);
    const stat = text && parseStat(text);
    return stat && groups.includes(stat.group) ? [{ id: Number(id), ...stat }] : [];
  });
}

/**
 * Writes `machine.jsonl`: every second, what the machine was doing and how long the services
 * and the disk took to answer, so a stall can be told from an overloaded runner, a slow disk,
 * a blocked process or D1. `report` gets a line when a probe stalls. It records process names,
 * numbers and probe names only, never arguments, environment or anything a service returned.
 */
export function startMonitor({ directory, probes, groups, report, now = Date.now }) {
  const descriptor = openSync(resolve(directory, "machine.jsonl"), "a");
  const abort = new AbortController();
  const running = new Map();
  const start = (name, work) => {
    if (running.has(name)) return;
    const entry = { since: now(), took: undefined };
    running.set(name, entry);
    work()
      .catch((error) => {
        entry.error = error.name;
      })
      .finally(() => {
        entry.took = now() - entry.since;
        if (entry.took >= STALL_MS && !abort.signal.aborted)
          report(
            `${name} took ${(entry.took / 1000).toFixed(1)}s from ${new Date(entry.since).toISOString()}; see machine.jsonl`,
          );
      });
  };
  const sample = async () => {
    let expected = now() + SAMPLE_MS;
    while (!abort.signal.aborted) {
      for (const [name, url] of Object.entries(probes))
        start(name, async () => {
          const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(GIVE_UP_MS)]);
          await (await fetch(url, { signal })).arrayBuffer();
        });
      start("disk", async () => {
        const file = await open(resolve(directory, ".disk-probe"), "w");
        try {
          await file.write("probe");
          await file.sync();
        } finally {
          await file.close();
        }
      });
      await delay(SAMPLE_MS, undefined, { signal: abort.signal }).catch(() => {});
      if (abort.signal.aborted) break;
      const at = now();
      const line = {
        at: new Date(at).toISOString(),
        // How late this process's own timer ran: the whole machine, if it is late too.
        lateMs: Math.max(0, at - expected),
        load: Number(loadavg()[0].toFixed(2)),
        freeMb: Math.round(freemem() / 2 ** 20),
        pressure: Object.fromEntries(
          ["cpu", "io", "memory"].flatMap((name) => {
            const text = read(`/proc/pressure/${name}`);
            return text ? [[name, pressure(text)]] : [];
          }),
        ),
        // Milliseconds each probe took, or has been waiting so far.
        probes: Object.fromEntries(
          [...running].map(([name, entry]) => [
            name,
            entry.took === undefined
              ? { waiting: at - entry.since }
              : { took: entry.took, ...(entry.error ? { error: entry.error } : {}) },
          ]),
        ),
        processes: processes(groups()),
      };
      for (const [name, entry] of running) if (entry.took !== undefined) running.delete(name);
      writeSync(descriptor, `${JSON.stringify(line)}\n`);
      expected = now() + SAMPLE_MS;
    }
  };
  const done = sample().finally(() => closeSync(descriptor));
  return {
    async stop() {
      abort.abort();
      await done;
    },
  };
}
