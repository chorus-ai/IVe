"use strict";

const { createClient } = require("redis");
const { connection } = require("./queue"); // reuse the same REDIS_HOST/REDIS_PORT resolution as BullMQ

let client;

// Backoff between reconnect attempts: 0.5s, 1s, 1.5s … capped at 30s.
const reconnectDelay = (retries) => Math.min((retries + 1) * 500, 30000);

function getRedisClient() {
  if (!client) {
    client = createClient({
      socket: {
        host: connection.host,
        port: connection.port,
        connectTimeout: 2000,
        // Keep reconnecting with backoff. It used to give up for good after the
        // first failure, so one dropped connection (a Redis restart, a network
        // blip) left caching off — and slow-query polling broken — until the
        // process restarted. If Redis isn't installed at all, this just keeps
        // retrying quietly every 30s; requests are unaffected (below).
        reconnectStrategy: reconnectDelay,
      },
      // Commands issued while disconnected must reject immediately, not queue —
      // otherwise a down Redis hangs the request instead of falling back to the DB.
      disableOfflineQueue: true,
    });

    // Log state changes only, not every failed retry.
    let up = false;
    let warned = false;
    client.on("ready", () => {
      if (warned) console.log("[redis] reconnected — caching enabled");
      up = true;
      warned = false;
    });
    client.on("error", (err) => {
      if (up || !warned) console.error("[redis] unavailable — caching disabled until it reconnects:", err.message);
      up = false;
      warned = true;
    });
    client.connect().catch((err) => console.error("[redis] connect failed:", err.message));
  }
  return client;
}

module.exports = { getRedisClient };
