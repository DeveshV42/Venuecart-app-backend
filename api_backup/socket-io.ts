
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

// Redis connection
const redisReady = Promise.all([
  pubClient.connect(),
  subClient.connect(),
])
  .then(() => {
    console.log("Venuecart Socket.IO Redis connected");
  })
  .catch((error) => {
    console.error(
      "Venuecart Socket.IO Redis connection failed:",
      error?.message || error
    );
    throw error;
  });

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

// Authenticate users using JWT
io.use(async (socket, next) => {
  try {
    await redisReady;
    await connectDB();

    const token = String(
      socket.handshake.auth?.token || ""
    );

    if (!token) {
      return next(
        new Error("Authentication token missing")
      );
    }

    const decoded = jwt.verify(
      token,
      jwtSecret
    ) as jwt.JwtPayload;

    if (!decoded.id) {
      return next(new Error("Invalid token"));
    }

    const user = await User.findById(decoded.id);

    if (!user || !user.active) {
      return next(
        new Error("Invalid or inactive account")
      );
    }

    const role = String(user.role);

    if (!["customer", "owner", "admin"].includes(role)) {
      return next(new Error("Invalid user role"));
    }

    socket.data.userId = String(user._id);
    socket.data.role = role;

    next();
  } catch (error: any) {
    console.error(
      "Socket authentication error:",
      error?.message || error
    );

    next(new Error("Socket authentication failed"));
  }
});

// Join authenticated private rooms
io.on("connection", (socket) => {
  const userId = socket.data.userId;
  const role = socket.data.role;

  if (role === "owner") {
    socket.join(`owner:${userId}`);
  }

  if (role === "customer") {
    socket.join(`customer:${userId}`);
  }

  if (role === "admin") {
    socket.join("admin");
  }

  console.log(
    `Venuecart socket connected: ${role} (${userId})`
  );

  socket.on("disconnect", (reason) => {
    console.log(
      `Venuecart socket disconnected: ${role}`,
      reason
    );
  });
});

// Export HTTP server for Vercel WebSocket Function
export default server;
