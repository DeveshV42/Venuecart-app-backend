
import { Emitter } from "@socket.io/redis-emitter";
import { createClient } from "redis";

let redisClient: ReturnType<typeof createClient> | null = null;
let emitterInstance: Emitter | null = null;
let connectionPromise: Promise<Emitter> | null = null;

export async function getRealtimeEmitter(): Promise<Emitter> {
  if (emitterInstance && redisClient?.isReady) {
    return emitterInstance;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = (async () => {
    const redisUrl = process.env.REDIS_URL;

    if (!redisUrl) {
      throw new Error("REDIS_URL is not configured");
    }

    if (!redisClient) {
      redisClient = createClient({
        url: redisUrl,
        socket: {
          reconnectStrategy: (retries) =>
            Math.min(retries * 500, 5000),
        },
      });

      redisClient.on("error", (error) => {
        console.error("Venuecart Redis emitter error:", error);
      });
    }

    if (!redisClient.isOpen) {
      await redisClient.connect();
    }

    emitterInstance = new Emitter(redisClient);

    console.log("Venuecart Redis emitter connected");

    return emitterInstance;
  })().catch((error) => {
    connectionPromise = null;
    emitterInstance = null;

    console.error(
      "Venuecart Redis emitter connection failed:",
      error?.message || error
    );

    throw error;
  });

  return connectionPromise;
}
