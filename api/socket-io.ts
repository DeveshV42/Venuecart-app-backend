
import http from "http";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { connectDB } from "../src/config/db";
import User from "../src/models/User";

const redisUrl = process.env.REDIS_URL;
const jwtSecret = process.env.JWT_SECRET;

if (!redisUrl) {
  throw new Error("REDIS_URL is not configured");
}

if (!jwtSecret) {
  throw new Error("JWT_SECRET is not configured");
}

// Redis publisher
const pubClient = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: null,
});

// Redis subscriber
const subClient = pubClient.duplicate({
  lazyConnect: true,
  maxRetriesPerRequest: null,
});

let redisReady: Promise<void> | null = null;

function connectRedis(): Promise<void> {
  if (!redisReady) {
    redisReady = Promise.all([
      pubClient.connect(),
      subClient.connect(),
    ])
      .then(() => {
        console.log("Venuecart Socket.IO Redis connected");
      })
      .catch((error) => {
        redisReady = null;

        console.error(
          "Socket.IO Redis connection failed:",
          error?.message || error
        );

        throw error;
      });
  }

  return redisReady;
}

// HTTP server
const server = http.createServer();

// Socket.IO server
const io = new Server(server, {
  path: "/api/socket-io/socket.io",

  transports: ["websocket"],

  cors: {
    origin: true,
    credentials: true,
  },

  adapter: createAdapter(pubClient, subClient),
});

// JWT authentication

io.use(async (socket, next) => {
  try {
    await redisReady;
    await connectDB();

    const token = String(socket.handshake.auth?.token || "").trim();

    if (!token) {
      console.error("Socket Auth: Token missing");
      return next(new Error("TOKEN_MISSING"));
    }

    if (!jwtSecret) {
      console.error("Socket Auth: JWT_SECRET missing");
      return next(new Error("JWT_SECRET_MISSING"));
    }

    let decoded: jwt.JwtPayload;

    try {
      decoded = jwt.verify(token, jwtSecret) as jwt.JwtPayload;
    } catch (error: any) {
      console.error("Socket JWT verification failed:", error.name);
      return next(
        new Error(
          error.name === "TokenExpiredError"
            ? "TOKEN_EXPIRED"
            : "INVALID_TOKEN"
        )
      );
    }

    const userId = decoded.id || decoded.userId || decoded._id;

    if (!userId) {
      console.error("Socket Auth: User ID missing in JWT payload");
      return next(new Error("USER_ID_MISSING"));
    }

    const user = await User.findById(userId);

    if (!user) {
      console.error("Socket Auth: User not found:", String(userId));
      return next(new Error("USER_NOT_FOUND"));
    }

    if (!user.active) {
      console.error("Socket Auth: User inactive:", String(userId));
      return next(new Error("USER_INACTIVE"));
    }

    const role = String(user.role);

    if (!["customer", "owner", "admin"].includes(role)) {
      console.error("Socket Auth: Invalid role:", role);
      return next(new Error("INVALID_ROLE"));
    }

    socket.data.userId = String(user._id);
    socket.data.role = role;

    console.log(`Socket Auth Success: ${role} (${userId})`);

    return next();
  } catch (error: any) {
    console.error("Socket authentication internal error:", {
      name: error?.name,
      message: error?.message,
    });

    return next(new Error("SOCKET_AUTH_INTERNAL_ERROR"));
  }
});


// Authenticated rooms
io.on("connection", (socket) => {
  const userId = socket.data.userId;
  const role = socket.data.role;

  if (role === "owner") {
    socket.join(`owner:${userId}`);
  }

  if (role === "customer") {
    socket.join(`customer:${userId}`);

    // Shared room for approved venue updates
    socket.join("customers");
  }

  if (role === "admin") {
    socket.join("admin");
  }

  console.log(
    `Venuecart Socket Connected: ${role} (${userId})`
  );

  socket.on("disconnect", (reason) => {
    console.log(
      `Venuecart Socket Disconnected: ${role}`,
      reason
    );
  });
});

// Vercel WebSocket Function
export default server;
