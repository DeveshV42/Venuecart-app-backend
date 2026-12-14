
import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import User from "../models/User";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: "customer" | "owner" | "admin";
    name: string;
    email: string;
  };
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }

  return secret;
}

export async function auth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const authorization = req.header("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Authentication token missing"
      });
    }

    const token = authorization.slice(7).trim();

    if (!token) {
      return res.status(401).json({
        message: "Authentication token missing"
      });
    }

    const decoded = jwt.verify(
      token,
      getJwtSecret()
    ) as jwt.JwtPayload;

    if (!decoded.id) {
      return res.status(401).json({
        message: "Invalid token payload"
      });
    }

    const user = await User.findById(decoded.id);

    if (!user || !user.active) {
      return res.status(401).json({
        message: "Invalid or inactive account"
      });
    }

    req.user = {
      id: String(user._id),
      role: user.role as "customer" | "owner" | "admin",
      name: user.name,
      email: user.email
    };

    return next();

  } catch (error: any) {
    console.error("AUTH ERROR:", error.name, error.message);

    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        message: "Session expired. Please login again."
      });
    }

    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({
        message: "Invalid authentication token"
      });
    }

    if (error.message === "JWT_SECRET is not configured") {
      return res.status(500).json({
        message: "Server authentication configuration error"
      });
    }

    return res.status(500).json({
      message: "Authentication verification failed"
    });
  }
}

export function allowRoles(
  ...roles: ("customer" | "owner" | "admin")[]
) {
  return (
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        message: "Not allowed"
      });
    }

    next();
  };
}
