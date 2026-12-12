import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("A24 two deterministic subprocess replays without credentials or external effects", () => {
  function replay() {
    const result = spawnSync(process.execPath, ["src/replay.ts"], {
      encoding: "utf8", env: {}, timeout: 15_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /External effects \| expected=0 observed=0/);
    return result.stdout;
  }
  assert.equal(replay(), replay());
});
