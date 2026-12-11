// Launches the backend (port 4000) and the Vite dev server (port 5173)
// as one process group so `npm run dev` starts the whole stack.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Each child gets an explicit cwd so we always hit the subpackage's own
// package.json — spawning plain `npm run dev` from the repo root would
// recursively re-run THIS script (fork bomb), saturating every core.
const procs = [
  ["server", "npm", ["run", "dev"], join(root, "server")],
  ["client", "npm", ["run", "dev"], join(root, "client")],
];

const children = procs.map(([label, cmd, args, cwd]) => {
  const child = spawn(cmd, args, { stdio: "inherit", shell: true, cwd });
  child.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[${label}] exited with code ${code}`);
    }
  });
  return { label, child };
});

const shutdown = () => {
  for (const { child } of children) child.kill();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
