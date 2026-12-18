import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const cli = resolve("src/cli/index.ts");
const tsx = import.meta.resolve("tsx");
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Runs `playdiff init demo <args>` in an empty directory. */
function init(...args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), "playdiff-cli-"));
  dirs.push(cwd);
  const r = spawnSync(process.execPath, ["--import", tsx.startsWith("file:") ? tsx : fileURLToPath(tsx), cli, "init", "demo", ...args], {
    cwd,
    encoding: "utf8",
  });
  const path = join(cwd, "integrations", "demo", "manifest.json");
  return {
    status: r.status,
    stderr: r.stderr,
    upstream: existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { upstream: { url: string; commit: string } }).upstream : null,
  };
}

const sha = "1234567890123456789012345678901234567890";
const url = "https://github.com/acme/widgets";
const defaults = { url: "https://github.com/OWNER/REPO", commit: "0".repeat(40) };

describe("playdiff init", () => {
  it.each([
    ["no flags", [], defaults],
    ["only --commit", ["--commit", sha], { ...defaults, commit: sha }],
    ["only --upstream", ["--upstream", url], { ...defaults, url }],
    ["both", ["--upstream", url, "--commit", sha], { url, commit: sha }],
    ["both, reversed", ["--commit", sha, "--upstream", url], { url, commit: sha }],
  ])("%s", (_name, args, expected) => {
    expect(init(...args).upstream).toMatchObject(expected);
  });

  it.each([
    ["--upstream", ["--upstream"]],
    ["--commit", ["--commit"]],
    ["--upstream", ["--upstream", "--commit", sha]],
  ])("refuses %s without a value and writes nothing (%j)", (flag, args) => {
    const r = init(...args);
    expect(r).toMatchObject({ status: 1, upstream: null });
    expect(r.stderr).toContain(`${flag} needs a value`);
  });
});
