
import http from "http";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { connectDB } from "../config/db";
import User from "../models/User";

// ========================================
// ENVIRONMENT CONFIGURATION
// ========================================

const PORT = Number(process.env.PORT || 5001);
const REDIS_URL = process.env.REDIS_URL;
const JWT_SECRET = process.env.JWT_SECRET;

if (!REDIS_URL) {
  throw new Error("REDIS_URL is not configured");
}

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not configured");
}

// ========================================
// REDIS CLIENTS
// ========================================

const pubClient = new Redis(REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: null,
});

const subClient = pubClient.duplicate({
  lazyConnect: true,
  maxRetriesPerRequest: null,
});

pubClient.on("error", (error) => {
  console.error("Socket Redis publisher error:", error);
});

subClient.on("error", (error) => {
  console.error("Socket Redis subscriber error:", error);
});

// ========================================
// CONNECT REDIS
// ========================================

async function connectRedis(): Promise<void> {
  if (pubClient.status === "wait") {
    await pubClient.connect();
  }

  if (subClient.status === "wait") {
    await subClient.connect();
  }

  if (
    pubClient.status !== "ready" ||
    subClient.status !== "ready"
  ) {
    throw new Error("Socket Redis clients are not ready");
  }

  console.log("Venuecart Socket.IO Redis connected");
}

// ========================================
// HTTP SERVER + HEALTH CHECK
// ========================================

const httpServer = http.createServer((req, res) => {
  console.log("REQUEST URL:", req.url);

  const pathname = req.url?.split("?")[0];

  if (pathname === "/health") {
    res.writeHead(200, {
      "Content-Type": "application/json",
    });

    res.end(
      JSON.stringify({
        success: true,
        service: "Venuecart Socket.IO",
        redis:
          pubClient.status === "ready" &&
          subClient.status === "ready",
        mongodb: true,
      })
    );

    return;
  }

  res.writeHead(404, {
    "Content-Type": "application/json",
  });

  res.end(
    JSON.stringify({
      success: false,
      message: "Socket server route not found",
      requestedUrl: req.url,
    })
  );
});

// ========================================
// SOCKET.IO INSTANCE
// ========================================

let io: Server;

// ========================================
// START SERVER
// ========================================

async function startServer(): Promise<void> {
  try {
    // 1. Connect MongoDB
    await connectDB();

    console.log("Venuecart Socket.IO MongoDB connected");

    // 2. Connect Redis
    await connectRedis();

    // 3. Create Redis adapter
    const redisAdapter = createAdapter(
      pubClient,
      subClient
    );

    // 4. Initialize Socket.IO
    io = new Server(httpServer, {
      path: "/api/socket-io/socket.io",

      transports: ["websocket"],

      cors: {
        origin: true,
        credentials: true,
      },

      adapter: redisAdapter,

      pingInterval: 25000,
      pingTimeout: 20000,
    });

    // ========================================
    // SOCKET AUTHENTICATION
    // ========================================

    io.use(async (socket, next) => {
      try {
        const token = String(
          socket.handshake.auth?.token || ""
        ).trim();

        if (!token) {
          return next(new Error("TOKEN_MISSING"));
        }

        let decoded: jwt.JwtPayload;

        try {
          decoded = jwt.verify(
            token,
            JWT_SECRET!
          ) as jwt.JwtPayload;
        } catch (error: any) {
          return next(
            new Error(
              error.name === "TokenExpiredError"
                ? "TOKEN_EXPIRED"
                : "INVALID_TOKEN"
            )
          );
        }

        const userId =
          decoded.id ||
          decoded.userId ||
          decoded._id;

        if (!userId) {
          return next(new Error("USER_ID_MISSING"));
        }

        // Find authenticated user
        const user = await User.findById(userId);

        if (!user) {
          return next(new Error("USER_NOT_FOUND"));
        }

        if (!user.active) {
          return next(new Error("USER_INACTIVE"));
        }

        const role = String(user.role);

        if (
          !["customer", "owner", "admin"].includes(role)
        ) {
          return next(new Error("INVALID_ROLE"));
        }

        socket.data.userId = String(user._id);
        socket.data.role = role;

        return next();
      } catch (error: any) {
        console.error(
          "Socket authentication error:",
          error
        );

        return next(
          new Error("SOCKET_AUTH_INTERNAL_ERROR")
        );
      }
    });

    // ========================================
    // SOCKET CONNECTION + ROOMS
    // ========================================

    io.on("connection", (socket) => {
      const userId = socket.data.userId;
      const role = socket.data.role;

      // Owner room
      if (role === "owner") {
        socket.join(`owner:${userId}`);
      }

      // Customer room
      if (role === "customer") {
        socket.join(`customer:${userId}`);
        socket.join("customers");
      }

      // Admin room
      if (role === "admin") {
        socket.join("admin");
      }

      console.log(
        `Socket connected: ${userId} (${role})`
      );

      socket.on("disconnect", (reason) => {
        console.log(
          `Socket disconnected: ${userId} (${reason})`
        );
      });
    });

    // ========================================
    // START HTTP SERVER
    // ========================================

    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(
        `Venuecart Socket.IO server listening on port ${PORT}`
      );

      console.log(
        "Venuecart Socket.IO path: /api/socket-io/socket.io"
      );
    });

  } catch (error) {
    console.error(
      "Socket server startup failed:",
      error
    );

    process.exit(1);
  }
}

// ========================================
// GRACEFUL SHUTDOWN
// ========================================

async function shutdown(): Promise<void> {
  console.log("Shutting down Socket.IO server...");

  try {
    if (io) {
      io.close();
    } else if (httpServer.listening) {
      httpServer.close();
    }

    await Promise.all([
      pubClient.quit(),
      subClient.quit(),
    ]);

    console.log("Venuecart Socket.IO shutdown complete");

    process.exit(0);
  } catch (error) {
    console.error("Shutdown error:", error);
    process.exit(1);
  }
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// ========================================
// RUN SERVER
// ========================================

startServer();
