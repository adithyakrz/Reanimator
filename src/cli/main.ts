#!/usr/bin/env node
import path from "node:path";
import { defaultDeps, runResurrection } from "../pipeline/pipeline.js";
import { scanner } from "../scanner/scanner.js";
import { runCli } from "./cli.js";
import { EXIT_INTERNAL } from "./exit-codes.js";

const pipelineDeps = defaultDeps();

runCli(
  process.argv.slice(2),
  { runResurrection: (options) => runResurrection(options, pipelineDeps), scanner, webRoot: path.resolve(__dirname, "..", "web") },
  {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  },
).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`Internal error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = EXIT_INTERNAL;
  },
);
