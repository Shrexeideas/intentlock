import { createServer, type Server } from "node:http";
import { createApp } from "../app.ts";
import type { OrderService } from "../orders/service.ts";

/**
 * Test helper: mounts the app on an OS-assigned ephemeral port so tests
 * exercise real HTTP behavior without touching the configured PORT. Forces
 * NODE_ENV=test FIRST so any database access uses an in-memory instance.
 *
 * Optional `orderService` override lets tests inject a service backed by a
 * mocked payment gateway.
 */
export async function startTestServer(deps?: { orderService?: OrderService }): Promise<{
  server: Server;
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}> {
  process.env.NODE_ENV = "test";
  const app = createApp(deps);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address && typeof address === "object") {
    const port = address.port;
    return {
      server,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      close: () =>
        new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        ),
    };
  }
  throw new Error("failed to start test server");
}
