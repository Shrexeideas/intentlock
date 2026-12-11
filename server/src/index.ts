import { createApp } from "./app.ts";
import { env } from "./config.ts";

/**
 * INTENTLOCK backend entrypoint. Mode selection (demo vs live) happens at
 * startup in config.ts and is reported honestly on /api/health.
 */
const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`[intentlock-server] listening on http://localhost:${env.PORT}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
