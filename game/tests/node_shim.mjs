// Run the JavaScriptCore test scripts under Node (Linux, Windows, or macOS without jsc). From the repository root:
//   node game/tests/node_shim.mjs game/tests/engine_test.mjs
//   node game/tests/node_shim.mjs game/tests/ui_smoke.mjs "scenario=vireon&auto=proposed"
// It provides the jsc globals the tests use (print, readFile, scriptArgs) and then imports the test.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [test, ...args] = process.argv.slice(2);
globalThis.print = (...a) => process.stdout.write(a.join(" ") + "\n");
globalThis.readFile = (p) => fs.readFileSync(p, 'utf8');
globalThis.scriptArgs = args;
await import(pathToFileURL(path.resolve(test)).href);
