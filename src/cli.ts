import { closeSync, existsSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DomainError, systemClock } from "./model.ts";
import { Harness } from "./harness.ts";
import { startDashboard } from "./dashboard.ts";
import { seedDemo } from "./demo.ts";
import { fixtureClock } from "./synthetic.ts";

function schedule(work: Harness, intervalMs = 30_000) {
  const tick = () => {
    try { work.scan(); }
    catch { process.stderr.write("scheduler_scan_failed\n"); }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}

function initialize(path: string) {
  closeSync(openSync(path, "wx", 0o600));
  const at = systemClock.now();
  const clock = { now: () => at };
  const work = new Harness(path, { clock });
  try {
    seedDemo(work, at);
    work.scan();
  } finally { work.close(); }
}

async function dashboard(path: string, principal: string, synthetic: boolean) {
  const clock = synthetic ? fixtureClock() : systemClock;
  const work = new Harness(path, { clock });
  try {
    if (synthetic) seedDemo(work, clock.now());
    const site = await startDashboard({ work, actor: work.launch(principal), synthetic });
    const stop = schedule(work);
    console.log(`${synthetic ? "Synthetic demo" : "Operator workspace"} ${site.origin}`);
    console.log(`Local sign-in code ${site.token}`);
    await new Promise<void>(resolve => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    stop();
    await site.close();
  } finally { work.close(); }
}

const [, , command, filename, principal, ...extra] = process.argv;
try {
  if (command === "demo" && !filename) {
    const dir = mkdtempSync(join(tmpdir(), "agency-demo-"));
    try { await dashboard(join(dir, "demo.sqlite"), "operator", true); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  } else if (command === "init" && filename && !principal) {
    initialize(filename);
    console.log("Initialized a synthetic workspace.");
  } else if (command === "dashboard" && filename && principal && !extra.length && existsSync(filename)) {
    await dashboard(filename, principal, false);
  } else if (command === "scan" && filename && !principal && existsSync(filename)) {
    const work = new Harness(filename);
    try { console.log(JSON.stringify(work.scan())); }
    finally { work.close(); }
  } else {
    throw new DomainError("usage: cli.ts demo | init DATABASE | dashboard DATABASE OPERATOR | scan DATABASE");
  }
} catch (error) {
  process.stderr.write(`${error instanceof DomainError ? error.code : "local_command_failed"}\n`);
  process.exitCode = 1;
}
