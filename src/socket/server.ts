
import http from "http";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { Server, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { connectDB } from "../config/db";
import User from "../models/User";

// ========================================
// ENVIRONMENT CONFIGURATION
// ========================================

const PORT = Number(process.env.PORT || 5001);

const REDIS_URL: string = (() => {
  const url = process.env.REDIS_URL;

  if (!url) {
    throw new Error("REDIS_URL is not configured");
  }

  return url;
})();

const JWT_SECRET: string = (() => {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "JWT_SECRET is missing or too short. Configure the same strong secret used by the REST API."
    );
  }

  return secret;
})();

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
  console.error(
    "Socket Redis publisher error:",
    error.message
  );
});

subClient.on("error", (error) => {
  console.error(
    "Socket Redis subscriber error:",
    error.message
  );
});

// ========================================
// REDIS CONNECTION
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
    throw new Error(
      "Socket Redis clients are not ready"
    );
  }

  console.log(
    "Venuecart Socket.IO Redis connected"
  );
}

// ========================================
// HTTP SERVER + HEALTH CHECK
// ========================================

const httpServer = http.createServer((req, res) => {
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

  // Socket.IO handles its own configured path.
  // This handler only responds to unrelated HTTP requests.
  res.writeHead(404, {
    "Content-Type": "application/json",
  });

  res.end(
    JSON.stringify({
      success: false,
      message: "Socket server route not found",
    })
  );
});

// ========================================
// SOCKET.IO INSTANCE
// ========================================

let io: Server | null = null;

// ========================================
// JWT AUTHENTICATION
// ========================================

async function authenticateSocket(
  socket: Socket,
  next: (err?: Error) => void
): Promise<void> {
  try {
    const token = String(
      socket.handshake.auth?.token || ""
    ).trim();

    if (!token) {
      return next(new Error("TOKEN_MISSING"));
    }

    let decoded: jwt.JwtPayload;

    try {
      const verified = jwt.verify(
        token,
        JWT_SECRET
      );

      if (
        typeof verified !== "object" ||
        verified === null
      ) {
        return next(new Error("INVALID_TOKEN"));
      }

      decoded = verified as jwt.JwtPayload;

    } catch (error: unknown) {
      const errorName =
        error instanceof Error ? error.name : "";

      console.error(
        "Socket JWT verification failed:",
        errorName
      );

      if (errorName === "TokenExpiredError") {
        return next(new Error("TOKEN_EXPIRED"));
      }

      if (errorName === "NotBeforeError") {
        return next(new Error("TOKEN_NOT_ACTIVE"));
      }

      return next(new Error("INVALID_TOKEN"));
    }

    const userId =
      decoded.id ||
      decoded.userId ||
      decoded._id;

    if (
      !userId ||
      typeof userId !== "string"
    ) {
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

  } catch (error: unknown) {
    console.error(
      "Socket authentication internal error:",
      error instanceof Error
        ? error.message
        : error
    );

    return next(
      new Error("SOCKET_AUTH_INTERNAL_ERROR")
    );
  }
}

// ========================================
// START SERVER
// ========================================

async function startServer(): Promise<void> {
  try {
    await connectDB();

    console.log(
      "Venuecart Socket.IO MongoDB connected"
    );

    await connectRedis();

    const redisAdapter = createAdapter(
      pubClient,
      subClient
    );

    io = new Server(httpServer, {
      path: "/api/socket-io/socket.io",

      // Support both transports for compatibility.
      transports: ["websocket", "polling"],

      cors: {
        origin: true,
        credentials: true,
        methods: ["GET", "POST"],
      },

      adapter: redisAdapter,

      pingInterval: 25000,
      pingTimeout: 20000,
    });

    // JWT authentication
    io.use(authenticateSocket);

    // ========================================
    // SOCKET CONNECTION + ROOMS
    // ========================================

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

    // ========================================
    // START HTTP SERVER
    // ========================================

    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(
        `Venuecart Socket.IO server listening on port ${PORT}`
      );

      console.log(
        "Socket path: /api/socket-io/socket.io"
      );

      console.log(
        "Socket transports: websocket, polling"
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
  console.log(
    "Shutting down Venuecart Socket.IO..."
  );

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

    console.log(
      "Venuecart Socket.IO shutdown complete"
    );

    process.exit(0);

  } catch (error) {
    console.error(
      "Shutdown error:",
      error
    );

    process.exit(1);
  }
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// ========================================
// RUN SERVER
// ========================================

startServer();
