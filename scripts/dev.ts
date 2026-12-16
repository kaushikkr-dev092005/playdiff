/** Runs the API server and the Vite dev server together. */
import { spawn } from "node:child_process";
import { join } from "node:path";

const node = process.execPath;
const procs = [
  spawn(node, ["--import", "tsx", "server/index.ts"], { stdio: "inherit", env: process.env }),
  spawn(node, [join("node_modules", "vite", "bin", "vite.js")], { stdio: "inherit", env: process.env }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
procs.forEach((p) =>
  p.on("exit", (code) => {
    stop();
    process.exit(code ?? 0);
  }),
);
