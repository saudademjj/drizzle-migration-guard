import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import exec = require("@actions/exec");

import { runDrizzleCheck } from "../src/checker.js";
import type { ConfigTarget } from "../src/types.js";

const workingDirectory = path.join(path.sep, "workspace");
const target: ConfigTarget = {
  configPath: path.join(workingDirectory, "drizzle.config.ts"),
  configPathRelative: "drizzle.config.ts",
  configDirectory: workingDirectory,
  configDirectoryRelative: "",
  migrationDirectory: path.join(workingDirectory, "drizzle"),
  migrationDirectoryRelative: "drizzle",
  schemaPatterns: [],
  relevantPatterns: [],
  needsDynamicResolution: false,
};

test("preserves partial output and rounds the timeout notice up to whole seconds", async (t) => {
  const run = t.mock.method(exec, "exec");
  run.mock.mockImplementation(async (_binary, _args, options) => {
    options?.listeners?.stdout?.(Buffer.from("Reading config"));
    options?.listeners?.stderr?.(Buffer.from("Partial output"));
    throw new Error("Process timed out");
  });

  const result = await runDrizzleCheck(target, workingDirectory, { timeoutMs: 1_001 });

  const [binary, args, options] = run.mock.calls[0].arguments;
  assert.equal(binary, "npx");
  assert.deepEqual(args, ["--no-install", "drizzle-kit", "check", "--config", target.configPath]);
  assert.ok(options && "timeout" in options);
  assert.equal(options.timeout, 1_001);
  assert.equal(result.exitCode, -1);
  assert.equal(result.timedOut, true);
  assert.equal(result.timeoutMs, 1_001);
  assert.equal(result.stdout, "Reading config");
  assert.equal(
    result.stderr,
    "Partial output\nProcess timed out\ndrizzle-kit check timed out after 2s.",
  );
});

test("reports an execution failure without adding a timeout notice", async (t) => {
  t.mock.method(exec, "exec", async () => {
    throw new Error("spawn npx ENOENT");
  });

  const result = await runDrizzleCheck(target, workingDirectory);

  assert.equal(result.exitCode, -1);
  assert.equal(result.timedOut, false);
  assert.equal(result.stderr, "spawn npx ENOENT");
});

test("only treats cancellation as a timeout when timeouts are enabled", async (t) => {
  t.mock.method(exec, "exec", async () => {
    throw new Error("The operation was canceled");
  });

  const result = await runDrizzleCheck(target, workingDirectory);
  assert.equal(result.timedOut, true);
  assert.equal(result.stderr, "The operation was canceled\ndrizzle-kit check timed out after 60s.");

  const disabled = await runDrizzleCheck(target, workingDirectory, { timeoutMs: 0 });
  assert.equal(disabled.timedOut, false);
  assert.equal(disabled.stderr, "The operation was canceled");
});

test("runs the local drizzle-kit from toolingDirectory in the working directory", async (t) => {
  const run = t.mock.method(exec, "exec");
  run.mock.mockImplementation(async () => 0);
  const toolingDirectory = path.join(path.sep, "tools");
  const executable = process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit";
  const expectedBinary = path.join(toolingDirectory, "node_modules", ".bin", executable);

  const result = await runDrizzleCheck(target, workingDirectory, { toolingDirectory });

  assert.equal(run.mock.callCount(), 1);
  const [binary, args, options] = run.mock.calls[0].arguments;
  assert.equal(binary, expectedBinary);
  assert.deepEqual(args, ["check", "--config", target.configPath]);
  assert.equal(options?.cwd, workingDirectory);
  assert.equal(result.command, `${expectedBinary} check --config ${target.configPath}`);
  assert.equal(result.exitCode, 0);
  assert.equal(result.timedOut, false);
});
