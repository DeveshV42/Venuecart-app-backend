
import http from "http";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { connectDB } from "../config/db";
import User from "../models/User";

const PORT = Number(process.env.PORT || 5001);
const REDIS_URL = process.env.REDIS_URL;
const JWT_SECRET = process.env.JWT_SECRET;

if (!REDIS_URL) {
  throw new Error("REDIS_URL is not configured");
}

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not configured");
}

// Redis clients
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

// Connect Redis before creating Socket.IO adapter
async function connectRedis(): Promise<void> {
  if (pubClient.status === "wait") {
    await pubClient.connect();
  }

  if (subClient.status === "wait") {
    await subClient.connect();
  }

  console.log("Venuecart Socket.IO Redis connected");
}

// HTTP server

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
        redis: pubClient.status === "ready",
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

res.writeHead(404, {
  "Content-Type": "application/json",
});

res.end(JSON.stringify({
  success: false,
  message: "Socket server route not found",
  requestedUrl: req.url,
}));

// Socket.IO instance will be initialized after Redis connection
let io: Server;

async function startServer() {
  try {
    // 1. Connect database
    await connectDB();
    console.log("Venuecart Socket.IO MongoDB connected");

    // 2. Connect Redis clients
    await connectRedis();

    // 3. Create adapter only after Redis connection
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

    // 5. Authenticate every socket connection
    io.use(async (socket, next) => {
      try {
        // Ensure Redis is connected before authentication
        await connectRedis();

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
        console.error("Socket authentication error:", error);

        return next(
          new Error("SOCKET_AUTH_INTERNAL_ERROR")
        );
      }
    });

    // 6. Join authenticated users to their rooms
    io.on("connection", (socket) => {
      const userId = socket.data.userId;
      const role = socket.data.role;

      if (role === "owner") {
        socket.join(`owner:${userId}`);
      }

      if (role === "customer") {
        socket.join(`customer:${userId}`);
        socket.join("customers");
      }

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

    // 7. Start persistent HTTP server
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(
        `Venuecart Socket.IO server listening on port ${PORT}`
      );
    });

  } catch (error) {
    console.error("Socket server startup failed:", error);

    process.exit(1);
  }
}

// Graceful shutdown
async function shutdown() {
  console.log("Shutting down Socket.IO server...");

  if (io) {
    io.close();
  }

  httpServer.close();

  try {
    await Promise.all([
      pubClient.quit(),
      subClient.quit(),
    ]);
  } catch (error) {
    console.error("Redis shutdown error:", error);
  }

  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

startServer();
