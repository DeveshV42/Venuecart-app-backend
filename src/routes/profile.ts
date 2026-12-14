
import { Router, Response } from "express";
import User from "../models/User";
import { auth, AuthRequest } from "../middleware/auth";

const router = Router();

// =====================================
// GET PROFILE
// GET /api/profile
// =====================================

router.get("/", auth, async (req, res: Response) => {
  try {
    const authReq = req as AuthRequest;

    const user = await User.findById(authReq.user?.id).select(
      "name email phone role"
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      profile: user,
      user,
    });

  } catch (error: any) {
    console.error("Profile fetch error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch profile",
    });
  }
});

// =====================================
// UPDATE MOBILE NUMBER
// PATCH /api/profile
// =====================================

router.patch("/", auth, async (req, res: Response) => {
  try {
    const authReq = req as AuthRequest;
    const { phone } = req.body;

    if (typeof phone !== "string") {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid mobile number",
      });
    }

    const cleanPhone = phone.trim();

    // Owner must save a valid mobile number
    if (
      authReq.user?.role === "owner" &&
      !/^[6-9]\d{9}$/.test(cleanPhone)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "A valid 10-digit mobile number is mandatory for owners",
      });
    }

    // Validate any non-empty mobile number
    if (
      cleanPhone &&
      !/^[6-9]\d{9}$/.test(cleanPhone)
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid 10-digit mobile number",
      });
    }

    const user = await User.findByIdAndUpdate(
      authReq.user?.id,
      {
        $set: {
          phone: cleanPhone,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).select("name email phone role");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Mobile number saved successfully",
      profile: user,
      user,
    });

  } catch (error: any) {
    console.error("Profile update error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update profile",
    });
  }
});

export default router;
