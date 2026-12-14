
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

export async function auth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const token = req.header("Authorization")?.replace(/^Bearer\s+/i, "");

    if (!token) {
      return res.status(401).json({
        message: "Authentication required"
      });
    }

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "dev-secret"
    ) as { id: string };

    const user = await User.findById(decoded.id);

    if (!user || !user.active) {
      return res.status(401).json({
        message: "Invalid account"
      });
    }

    req.user = {
      id: String(user._id),
      role: user.role as "customer" | "owner" | "admin",
      name: user.name,
      email: user.email
    };

    next();
  } catch {
    return res.status(401).json({
      message: "Invalid or expired token"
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
