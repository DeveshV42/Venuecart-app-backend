
import dotenv from "dotenv";
dotenv.config();

import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "path";
import fs from "fs";

import { connectDB } from "./config/db";

import authRoutes from "./routes/auth";
import venueRoutes from "./routes/venues";
import bookingRoutes from "./routes/bookings";
import paymentRoutes from "./routes/payments";
import adminRoutes from "./routes/admin";
import profileRoutes from "./routes/profile";

const app = express();

const isVercel = process.env.VERCEL === "1";

// Trust Vercel proxy
app.set("trust proxy", 1);

// CORS configuration
const allowedOrigins = (process.env.CLIENT_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Native mobile applications and server requests
    if (!origin) {
      return callback(null, true);
    }

    // Explicit wildcard configuration
    if (allowedOrigins.includes("*")) {
      return callback(null, true);
    }

    // Allow configured frontend domains
    const normalizedOrigin = origin.replace(/\/+$/, "");

    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    console.error("CORS blocked origin:", origin);

    return callback(new Error("Origin not allowed by CORS"));
  },

  credentials: true,

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Accept",
    "X-Requested-With",
  ],

  optionsSuccessStatus: 204,
};

// CORS middleware
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// Security
app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  })
);

// JSON parser
app.use(express.json({ limit: "1mb" }));

// URL encoded parser
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, _res, next) => {
  console.log(
    `[API REQUEST] ${req.method} ${req.originalUrl}`
  );
  next();
});

// Rate limiter
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  })
);

// Local uploads only
if (!isVercel) {
  const uploadsDirectory = path.resolve(
    process.cwd(),
    "uploads"
  );

  fs.mkdirSync(uploadsDirectory, {
    recursive: true,
  });

  app.use(
    "/uploads",
    express.static(uploadsDirectory)
  );
}

// Root endpoint
app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Venuecart API is running",
    health: "/api/health",
  });
});

// Health endpoint
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    status: "ok",
    app: "Venuecart API",
    environment: isVercel ? "vercel" : "local",
  });
});

// MongoDB connection middleware
app.use("/api", async (_req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error: any) {
    console.error(
      "DATABASE CONNECTION ERROR:",
      error?.message || error
    );

    res.status(503).json({
      success: false,
      message: "Database connection failed",
    });
  }
});

// Authentication routes
app.use("/api/auth", authRoutes);

// Venue routes
app.use("/api/venues", venueRoutes);

// Booking routes
app.use("/api/bookings", bookingRoutes);

// Payment routes
app.use("/api/payments", paymentRoutes);

// Admin routes
app.use("/api/admin", adminRoutes);

// Profile routes
app.use("/api/profile", profileRoutes);

// API 404 handler
app.use((req, res) => {
  console.error(
    `[API 404] ${req.method} ${req.originalUrl}`
  );

  res.status(404).json({
    success: false,
    message: "API route not found",
    path: req.originalUrl,
  });
});

// Global error handler
app.use(
  (
    error: any,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error(
      "API ERROR:",
      error?.message || error
    );

    if (res.headersSent) {
      return;
    }

    res.status(error.status || 500).json({
      success: false,
      message:
        error.message || "Internal server error",
    });
  }
);

// Local development server
if (!isVercel) {
  const port = Number(process.env.PORT || 5000);

  app.listen(port, "0.0.0.0", () => {
    console.log(
      `Venuecart API running on port ${port}`
    );
  });
}

export default app;
