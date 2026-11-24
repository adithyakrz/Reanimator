// Fixture for the Sandbox termination property. Only ever loaded inside a Sandbox child process.
// f(mode, n, logPath): 0 returns [n * 2, pid], 1 loops forever, 2 never resolves, 3 calls process.exit(n).
const fs = require("node:fs");

exports.f = (mode, n, logPath) => {
  fs.appendFileSync(logPath, process.pid + "\n");
  if (mode === 1) for (;;) { /* runaway */ }
  if (mode === 2) return new Promise(() => {});
  if (mode === 3) process.exit(n);
  return [n * 2, process.pid];
};
