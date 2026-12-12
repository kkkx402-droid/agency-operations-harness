import { parentPort, workerData } from "node:worker_threads";
import { CaseService } from "../src/service.ts";
import { fixtureClock } from "../src/synthetic.ts";
import { DomainError } from "../src/model.ts";

const { path, principal, operation, input, gate } = workerData;
const service = new CaseService(path, { clock: fixtureClock() });
const actor = service.launch(principal);
parentPort!.postMessage("ready");
Atomics.wait(new Int32Array(gate), 0, 0);
try {
  if (operation === "follow") service.followCase(actor, input);
  else service.claimTask(actor, input);
  parentPort!.postMessage("committed");
} catch (error) {
  if (!(error instanceof DomainError)) throw error;
  parentPort!.postMessage(error.code);
} finally {
  service.close();
}
