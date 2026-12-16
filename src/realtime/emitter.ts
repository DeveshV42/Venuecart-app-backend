
import { Emitter } from "@socket.io/redis-emitter";
import { createClient } from "redis";

const redisUrl = process.env.REDIS_URL;

if (!redisUrl) {
  throw new Error("REDIS_URL is not configured");
}

const redisClient = createClient({
  url: redisUrl,
});

redisClient.on("error", (error) => {
  console.error("Venuecart Redis emitter error:", error);
});

let emitterInstance: Emitter | null = null;
let connectionPromise: Promise<Emitter> | null = null;

export async function getRealtimeEmitter(): Promise<Emitter> {
  if (emitterInstance && redisClient.isReady) {
    return emitterInstance;
  }

  if (!connectionPromise) {
    connectionPromise = (async () => {
      if (!redisClient.isOpen) {
        await redisClient.connect();
      }

      emitterInstance = new Emitter(redisClient);

      console.log("Venuecart Redis emitter connected");

      return emitterInstance;
    })().catch((error) => {
      connectionPromise = null;
      emitterInstance = null;
      throw error;
    });
  }

  return connectionPromise;
}
