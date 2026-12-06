// Runs a WASI build of the scenario runner under Node's built-in WASI: node run_wasi.mjs scen.wasm <target dir> > trace
// Only the target/ directory is visible to the module (as /target); the suites read their test data from /target/tests.
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
const [wasmPath, targetDir] = process.argv.slice(2);
const wasi = new WASI({ version: "preview1", args: ["scenarios", "/target/tests"], env: { TZ: "UTC" }, preopens: { "/target": targetDir }, returnOnExit: true });
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), wasi.getImportObject());
process.exitCode = wasi.start(instance);
