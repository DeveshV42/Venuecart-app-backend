
import { Router } from "express";
import mongoose from "mongoose";

import { auth, allowRoles } from "../middleware/auth";
import User from "../models/User";
import Venue from "../models/Venue";
import Booking from "../models/Booking";

import { getRealtimeEmitter } from "../realtime/emitter";

const router = Router();

router.use(auth, allowRoles("admin"));

const LIMIT = 300;

// ==========================================
// REALTIME VENUE EVENT HELPER
// ==========================================

const emitVenueRealtime = async (
  event: string,
  venueId: string,
  ownerId: string,
  status: string,
  rooms: string[]
) => {
  try {
    const emitter = await getRealtimeEmitter();

    const eventData = {
      venueId,
      ownerId,
      status,
      timestamp: Date.now()
    };

    for (const room of rooms) {
      emitter.to(room).emit(event, eventData);
    }

    console.log(`Realtime ${event} sent for venue: ${venueId}`);
  } catch (error: any) {
    console.error(
      `Realtime ${event} failed:`,
      error?.message || error
    );
  }
};

// ==========================================
// HELPERS
// ==========================================

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const validId = (id: string) =>
  mongoose.Types.ObjectId.isValid(id);

const parseStringArray = (value: any): string[] | null => {
  if (Array.isArray(value)) {
    if (!value.every((item) => typeof item === "string")) {
      return null;
    }

    return value.map((item) => item.trim()).filter(Boolean);
  }

  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }

  return null;
};

// ==========================================
// STATS
// ==========================================

router.get("/stats", async (_req, res) => {
  try {
    const [users, venues, pendingVenues, bookings] = await Promise.all([
      User.countDocuments().exec(),
      Venue.countDocuments().exec(),
      Venue.countDocuments({ status: "pending" }).exec(),
      Booking.countDocuments().exec()
    ]);

    return res.json({
      users,
      venues,
      pendingVenues,
      bookings
    });

  } catch (error) {
    console.error("ADMIN STATS ERROR:", error);

    return res.status(500).json({
      message: "Unable to load statistics"
    });
  }
});

// ==========================================
// USERS
// ==========================================

router.get("/users", async (req, res) => {
  try {
    const filter: Record<string, any> = {};

    const role = String(req.query.role || "all");
    const search = String(req.query.q || "").trim();
    const active = String(req.query.active || "all");

    if (!["all", "customer", "owner", "admin"].includes(role)) {
      return res.status(400).json({
        message: "Invalid role filter"
      });
    }

    if (!["all", "true", "false"].includes(active)) {
      return res.status(400).json({
        message: "Invalid active filter"
      });
    }

    if (role !== "all") {
      filter.role = role;
    }

    if (active !== "all") {
      filter.active = active === "true";
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { name: regex },
        { email: regex },
        { phone: regex }
      ];
    }

    const users = await User.find(filter)
      .select("-passwordHash")
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean()
      .exec();

    return res.json(users);

  } catch (error) {
    console.error("ADMIN USERS ERROR:", error);

    return res.status(500).json({
      message: "Unable to fetch users"
    });
  }
});

// ==========================================
// UPDATE USER
// ==========================================

router.patch("/users/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid user ID"
      });
    }

    const existingUser = await User.findById(id)
      .select("role")
      .lean()
      .exec();

    if (!existingUser) {
      return res.status(404).json({
        message: "User not found"
      });
    }

    if (existingUser.role === "admin") {
      return res.status(403).json({
        message: "Admin profiles cannot be edited here"
      });
    }

    const updates: Record<string, any> = {};

    const { name, email, phone, role, active } = req.body || {};

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          message: "Valid name is required"
        });
      }

      updates.name = name.trim();
    }

    if (email !== undefined) {
      if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({
          message: "Valid email is required"
        });
      }

      updates.email = email.trim().toLowerCase();
    }

    if (phone !== undefined) {
      if (typeof phone !== "string") {
        return res.status(400).json({
          message: "Invalid phone number"
        });
      }

      updates.phone = phone.trim();
    }

    if (role !== undefined) {
      if (!["customer", "owner"].includes(String(role))) {
        return res.status(400).json({
          message: "Role must be customer or owner"
        });
      }

      updates.role = role;
    }

    if (active !== undefined) {
      if (typeof active !== "boolean") {
        return res.status(400).json({
          message: "Active must be true or false"
        });
      }

      updates.active = active;
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({
        message: "No valid fields provided"
      });
    }

    const user = await User.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    )
      .select("-passwordHash")
      .lean()
      .exec();

    return res.json({
      success: true,
      message: "User profile updated successfully",
      user
    });

  } catch (error: any) {
    console.error("ADMIN UPDATE USER ERROR:", error);

    if (error?.code === 11000) {
      return res.status(409).json({
        message: "This email address is already registered"
      });
    }

    return res.status(500).json({
      message: error?.message || "Unable to update user"
    });
  }
});

// ==========================================
// DELETE USER
// ==========================================

router.delete("/users/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid user ID"
      });
    }

    const user = await User.findById(id)
      .select("role")
      .lean()
      .exec();

    if (!user) {
      return res.status(404).json({
        message: "User not found"
      });
    }

    if (user.role === "admin") {
      return res.status(403).json({
        message: "Admin accounts cannot be deleted"
      });
    }

    const [ownedVenue, customerBooking] = await Promise.all([
      Venue.exists({ owner: id }),
      Booking.exists({ customer: id })
    ]);

    if (ownedVenue || customerBooking) {
      return res.status(409).json({
        message: "This user has linked venues or bookings. Deactivate the account instead."
      });
    }

    await User.findByIdAndDelete(id).exec();

    return res.json({
      success: true,
      message: "User deleted successfully"
    });

  } catch (error) {
    console.error("ADMIN DELETE USER ERROR:", error);

    return res.status(500).json({
      message: "Unable to delete user"
    });
  }
});

// ==========================================
// GET ADMIN VENUES - OPTIMIZED
// ==========================================

router.get("/venues", async (req, res) => {
  const startedAt = Date.now();

  try {
    const allowedStatuses = [
      "pending",
      "approved",
      "rejected",
      "all"
    ];

    const status = String(req.query.status || "all");
    const search = String(req.query.q || "").trim();

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Invalid venue status"
      });
    }

    const filter: Record<string, any> = {};

    if (status !== "all") {
      filter.status = status;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { name: regex },
        { city: regex },
        { address: regex }
      ];
    }

    const venues = await Venue.find(filter)
      .populate("owner", "name email phone")
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean()
      .exec();

    console.log("ADMIN VENUES PERFORMANCE:", {
      duration: Date.now() - startedAt,
      count: venues.length,
      status,
      searched: Boolean(search)
    });

    return res.json(venues);

  } catch (error) {
    console.error("ADMIN VENUES ERROR:", error);

    return res.status(500).json({
      message: "Unable to fetch venues"
    });
  }
});

// ==========================================
// ADMIN EDIT VENUE
// ==========================================

router.patch("/venues/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid venue ID"
      });
    }

    const allowedFields = [
      "name",
      "description",
      "city",
      "address",
      "venueType",
      "capacity",
      "pricePerEvent",
      "amenities",
      "images"
    ];

    const updates: Record<string, any> = {};

    for (const field of allowedFields) {
      if (req.body?.[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }

    if (updates.name !== undefined) {
      if (
        typeof updates.name !== "string" ||
        !updates.name.trim()
      ) {
        return res.status(400).json({
          message: "Venue name is required"
        });
      }

      updates.name = updates.name.trim();
    }

    for (const field of [
      "description",
      "city",
      "address",
      "venueType"
    ]) {
      if (updates[field] !== undefined) {
        if (typeof updates[field] !== "string") {
          return res.status(400).json({
            message: `Invalid ${field}`
          });
        }

        updates[field] = updates[field].trim();
      }
    }

    if (updates.capacity !== undefined) {
      const capacity = Number(updates.capacity);

      if (!Number.isInteger(capacity) || capacity < 1) {
        return res.status(400).json({
          message: "Capacity must be a positive whole number"
        });
      }

      updates.capacity = capacity;
    }

    if (updates.pricePerEvent !== undefined) {
      const price = Number(updates.pricePerEvent);

      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({
          message: "Price must be zero or greater"
        });
      }

      updates.pricePerEvent = price;
    }

    for (const field of ["amenities", "images"]) {
      if (updates[field] !== undefined) {
        const parsed = parseStringArray(updates[field]);

        if (!parsed) {
          return res.status(400).json({
            message: `${field} must be a list or comma-separated text`
          });
        }

        updates[field] = parsed;
      }
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({
        message: "No venue fields provided"
      });
    }

    const venue = await Venue.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    )
      .populate("owner", "name email phone")
      .exec();

    if (!venue) {
      return res.status(404).json({
        message: "Venue not found"
      });
    }

    const ownerId = String(
      (venue.owner as any)?._id || venue.owner
    );

    await emitVenueRealtime(
      "venue:updated",
      String(venue._id),
      ownerId,
      String(venue.status),
      [
        `owner:${ownerId}`,
        "admin",
        "customers"
      ]
    );

    return res.json({
      success: true,
      message: "Venue updated successfully",
      venue
    });

  } catch (error: any) {
    console.error("ADMIN UPDATE VENUE ERROR:", error);

    return res.status(500).json({
      message: error?.message || "Unable to update venue"
    });
  }
});

// ==========================================
// ADMIN APPROVE OR REJECT VENUE
// ==========================================

router.patch("/venues/:id/review", async (req, res) => {
  try {
    const { id } = req.params;
    const status = String(req.body?.status || "");

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid venue ID"
      });
    }

    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({
        message: "Status must be approved or rejected"
      });
    }

    const venue = await Venue.findByIdAndUpdate(
      id,
      {
        $set: {
          status,
          rejectionReason:
            status === "rejected"
              ? String(req.body?.reason || "Not approved by admin")
              : ""
        }
      },
      { new: true, runValidators: true }
    )
      .populate("owner", "name email phone")
      .exec();

    if (!venue) {
      return res.status(404).json({
        message: "Venue not found"
      });
    }

    const ownerId = String(
      (venue.owner as any)?._id || venue.owner
    );

    await emitVenueRealtime(
      status === "approved"
        ? "venue:approved"
        : "venue:rejected",
      String(venue._id),
      ownerId,
      status,
      [
        `owner:${ownerId}`,
        "admin",
        "customers"
      ]
    );

    return res.json({
      success: true,
      message: `Venue ${status} successfully`,
      venue
    });

  } catch (error: any) {
    console.error("ADMIN VENUE REVIEW ERROR:", error);

    return res.status(500).json({
      message: error?.message || "Unable to review venue"
    });
  }
});

// ==========================================
// ADMIN DELETE VENUE
// ==========================================

router.delete("/venues/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid venue ID"
      });
    }

    const venue = await Venue.findById(id)
      .select("owner")
      .lean()
      .exec();

    if (!venue) {
      return res.status(404).json({
        message: "Venue not found"
      });
    }

    const linkedBooking = await Booking.exists({
      venue: id
    });

    if (linkedBooking) {
      return res.status(409).json({
        message: "Venue has linked bookings. Preserve booking history and manage venue status instead."
      });
    }

    await Venue.findByIdAndDelete(id).exec();

    const ownerId = String(venue.owner);

    await emitVenueRealtime(
      "venue:deleted",
      String(id),
      ownerId,
      "deleted",
      [
        `owner:${ownerId}`,
        "admin",
        "customers"
      ]
    );

    return res.json({
      success: true,
      message: "Venue deleted successfully"
    });

  } catch (error) {
    console.error("ADMIN DELETE VENUE ERROR:", error);

    return res.status(500).json({
      message: "Unable to delete venue"
    });
  }
});

// ==========================================
// BOOKINGS
// ==========================================

router.get("/bookings", async (req, res) => {
  try {
    const allowedStatuses = [
      "all",
      "pending",
      "confirmed",
      "rejected",
      "cancelled",
      "completed"
    ];

    const status = String(req.query.status || "all");

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Invalid booking status"
      });
    }

    const filter: Record<string, any> = {};

    if (status !== "all") {
      filter.status = status;
    }

    const bookings = await Booking.find(filter)
      .populate("customer", "name email phone")
      .populate("venue", "name city address")
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean()
      .exec();

    return res.json(bookings);

  } catch (error) {
    console.error("ADMIN BOOKINGS ERROR:", error);

    return res.status(500).json({
      message: "Unable to fetch bookings"
    });
  }
});

// ==========================================
// UPDATE BOOKING STATUS
// ==========================================

router.patch("/bookings/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const status = String(req.body?.status || "");

    if (!validId(id)) {
      return res.status(400).json({
        message: "Invalid booking ID"
      });
    }

    const allowedStatuses = [
      "pending",
      "confirmed",
      "rejected",
      "cancelled",
      "completed"
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Invalid booking status"
      });
    }

    const booking = await Booking.findByIdAndUpdate(
      id,
      { $set: { status } },
      { new: true, runValidators: true }
    )
      .populate("customer", "name email phone")
      .populate("venue", "name city address")
      .exec();

    if (!booking) {
      return res.status(404).json({
        message: "Booking not found"
      });
    }

    return res.json({
      success: true,
      message: "Booking status updated successfully",
      booking
    });

  } catch (error) {
    console.error("ADMIN UPDATE BOOKING ERROR:", error);

    return res.status(500).json({
      message: "Unable to update booking"
    });
  }
});

export default router;
