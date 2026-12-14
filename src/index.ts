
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

import { verifyEmailConnection } from "./utils/email";

const app = express();

app.set("trust proxy", 1);

// Security
app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  })
);

// CORS
app.use(
  cors({
    origin:
      process.env.CLIENT_ORIGIN === "*"
        ? true
        : process.env.CLIENT_ORIGIN?.split(","),
  })
);

// JSON body parser
app.use(express.json({ limit: "1mb" }));

// Rate limiter
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
  })
);

// Uploads directory
const uploadsDirectory = path.resolve(
  process.cwd(),
  "uploads"
);

fs.mkdirSync(uploadsDirectory, { recursive: true });

// Serve uploaded venue images
app.use(
  "/uploads",
  express.static(uploadsDirectory)
);

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "Venuecart API",
  });
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/venues", venueRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);

// Server port
const port = Number(process.env.PORT || 5000);

// Start server
async function startServer() {
  try {
    await connectDB();

    console.log("MongoDB connected successfully");

    try {
      await verifyEmailConnection();
      console.log("Venuecart SMTP connected successfully!");
    } catch (emailError: any) {
      console.error(
        "SMTP connection failed:",
        emailError?.message || emailError
      );

      console.log(
        "Server will continue without email notifications."
      );
    }

    app.listen(port, "0.0.0.0", () => {
      console.log(
        `Venuecart API running on port ${port}`
      );
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
}

startServer();
