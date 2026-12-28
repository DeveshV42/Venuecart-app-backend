
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import User from "../models/User";

const router = Router();

// ========================================
// JWT CONFIGURATION
// ========================================

const JWT_SECRET: string = (() => {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "JWT_SECRET is missing or too short. Configure a strong secret of at least 32 characters."
    );
  }

  return secret;
})();

// ========================================
// VALIDATION SCHEMAS
// ========================================

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().email().max(150),
  phone: z.string().max(20).optional(),
  password: z.string().min(8).max(100),
  role: z.enum(["customer", "owner"]).default("customer"),
});

// ========================================
// TOKEN GENERATION
// ========================================

function generateToken(userId: string): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET is missing or invalid");
  }

  return jwt.sign(
    { id: userId },
    secret,
    { expiresIn: "7d" }
  );
}

// ========================================
// REGISTER
// ========================================

router.post("/register", async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid registration details",
        errors: parsed.error.flatten(),
      });
    }

    const { name, email, phone, password, role } = parsed.data;

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "Email already registered",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await User.create({
      name,
      email: normalizedEmail,
      phone,
      passwordHash,
      role,
    });

    const token = generateToken(String(user._id));

    return res.status(201).json({
      success: true,
      message: "Registration successful",
      token,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error: any) {
    console.error("Registration error:", error);

    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email already registered",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Registration failed",
    });
  }
});

// ========================================
// LOGIN
// ========================================

router.post("/login", async (req, res) => {
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

    const password = String(req.body.password || "");

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required",
      });
    }

    const user = await User.findOne({ email })
      .select("+passwordHash");

    if (
      !user ||
      !user.active ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      return res.status(401).json({
        success: false,
        message: "Email or password is incorrect",
      });
    }

    const token = generateToken(String(user._id));

    return res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Login failed",
    });
  }
});

export default router;
