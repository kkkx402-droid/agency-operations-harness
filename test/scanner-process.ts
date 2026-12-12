import { Harness } from "../src/harness.ts";
import { FakeClock } from "../src/model.ts";

const [, , path, at] = process.argv;
const work = new Harness(path, { clock: new FakeClock(at) });
try { console.log(JSON.stringify(work.scan())); }
finally { work.close(); }
