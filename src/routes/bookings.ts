
import { Router } from "express";
import { z } from "zod";

import Booking from "../models/Booking";
import Venue from "../models/Venue";

import {
  auth,
  allowRoles,
  AuthRequest,
} from "../middleware/auth";

import { sendVenuecartEmail } from "../utils/email";

const router = Router();

// =====================================
// CUSTOMER CREATE BOOKING
// POST /api/bookings
// =====================================

router.post(
  "/",
  auth,
  allowRoles("customer"),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        venueId: z.string().min(1),
        eventDate: z.string().datetime(),
        eventType: z.string().optional(),
        guests: z.number().int().positive(),
        phone: z.string().trim().regex(/^[6-9]\d{9}$/),
        notes: z.string().max(1000).optional(),
      });

      const parsed = schema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          message: "Invalid booking details",
          errors: parsed.error.flatten(),
        });
      }

      const venue = await Venue.findOne({
        _id: parsed.data.venueId,
        status: "approved",
      }).populate("owner", "name email phone");

      if (!venue) {
        return res.status(404).json({
          success: false,
          message: "Venue not available",
        });
      }

      if (parsed.data.guests > venue.capacity) {
        return res.status(400).json({
          success: false,
          message: "Guest count exceeds venue capacity",
        });
      }

      const eventDate = new Date(parsed.data.eventDate);

      if (eventDate.getTime() <= Date.now()) {
        return res.status(400).json({
          success: false,
          message: "Event date must be in the future",
        });
      }

      const conflict = await Booking.findOne({
        venue: venue._id,
        eventDate,
        status: { $in: ["pending", "confirmed"] },
      });

      if (conflict) {
        return res.status(409).json({
          success: false,
          message: "A booking request already exists for this date",
        });
      }

      const booking = await Booking.create({
        customer: req.user!.id,
        venue: venue._id,
        eventDate,
        eventType: parsed.data.eventType || "Other",
        guests: parsed.data.guests,
        phone: parsed.data.phone,
        notes: parsed.data.notes || "",
        amount: venue.pricePerEvent,
        status: "pending",
      });

      await booking.populate("venue");
      await booking.populate("customer", "name email");

      const owner: any = venue.owner;
      const customer: any = booking.customer;

      let emailSent = false;

      if (owner?.email) {
        try {
          const emailHtml = `
            <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:25px;background:#f5f8f8;border-radius:12px;">

              <div style="background:#102A43;color:white;padding:22px;border-radius:10px;text-align:center;">
                <h1>Venuecart</h1>
                <p>New Booking Request</p>
              </div>

              <div style="background:white;padding:22px;margin-top:18px;border-radius:10px;">

                <h2 style="color:#0F766E;">New Booking Received!</h2>

                <p>Hello ${owner.name || "Venue Owner"},</p>
                <p>A customer has submitted a booking request.</p>

                <h3>Booking Details</h3>

                <p><b>Booking ID:</b> ${booking.id}</p>
                <p><b>Venue:</b> ${venue.name}</p>
                <p><b>Customer:</b> ${customer?.name || "Customer"}</p>
                <p><b>Customer Email:</b> ${customer?.email || "Not available"}</p>
                <p><b>Customer Contact:</b> +91 ${booking.phone}</p>

                <p><b>Event Date:</b>
                  ${eventDate.toLocaleString("en-IN", {
                    dateStyle: "long",
                    timeStyle: "short",
                    timeZone: "Asia/Kolkata",
                  })}
                </p>

                <p><b>Event Type:</b> ${parsed.data.eventType || "Not specified"}</p>
                <p><b>Guests:</b> ${parsed.data.guests}</p>
                <p><b>Amount:</b> ₹${Number(venue.pricePerEvent).toLocaleString("en-IN")}</p>
                <p><b>Notes:</b> ${parsed.data.notes || "No additional notes"}</p>
                <p><b>Status:</b> Pending</p>

                <hr />

                <p>Please log in to your Venuecart owner account to review this booking.</p>

              </div>

              <p style="text-align:center;color:#82919D;font-size:12px;">
                Automated notification from Venuecart.
              </p>

            </div>
          `;

          await sendVenuecartEmail(
            owner.email,
            `New Booking Request - ${venue.name}`,
            emailHtml
          );

          emailSent = true;
          console.log("Owner booking notification email sent successfully");

        } catch (emailError: any) {
          console.error("Booking email failed:", emailError.message);
        }
      }

      return res.status(201).json({
        success: true,
        message: "Booking request submitted successfully",
        emailSent,
        booking,
      });

    } catch (error: any) {
      console.error("Booking creation error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to submit booking request",
      });
    }
  }
);

// =====================================
// CUSTOMER MY BOOKINGS
// GET /api/bookings/mine
// =====================================

router.get(
  "/mine",
  auth,
  allowRoles("customer"),
  async (req: AuthRequest, res) => {
    try {
      const bookings = await Booking.find({
        customer: req.user!.id,
      })
        .populate({
          path: "venue",
          select: "name city address images pricePerEvent capacity",
        })
        .sort({ createdAt: -1 })
        .lean();

      return res.status(200).json({
        success: true,
        bookings,
      });

    } catch (error: any) {
      console.error("Customer bookings error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load bookings",
      });
    }
  }
);

// =====================================
// OWNER BOOKING REQUESTS
// GET /api/bookings/owner
// =====================================

router.get(
  "/owner",
  auth,
  allowRoles("owner"),
  async (req: AuthRequest, res) => {
    try {
      const venues = await Venue.find({
        owner: req.user!.id,
      }).select("_id");

      const venueIds = venues.map((venue) => venue._id);

      const bookings = await Booking.find({
        venue: { $in: venueIds },
      })
        .populate({
          path: "venue",
          populate: {
            path: "owner",
            select: "name email phone",
          },
        })
        .populate("customer", "name email")
        .sort({ createdAt: -1 })
        .lean();

      return res.status(200).json({
        success: true,
        bookings,
      });

    } catch (error: any) {
      console.error("Owner bookings error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load owner bookings",
      });
    }
  }
);

// =====================================
// UPDATE BOOKING STATUS
// PATCH /api/bookings/:id/status
// =====================================

router.patch(
  "/:id/status",
  auth,
  async (req: AuthRequest, res) => {
    try {
      const status = String(req.body.status || "").toLowerCase();

      if (
        !["confirmed", "rejected", "cancelled", "completed"].includes(status)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid status",
        });
      }

      const booking = await Booking.findById(req.params.id)
        .populate({
          path: "venue",
          populate: {
            path: "owner",
            select: "name email phone",
          },
        })
        .populate("customer", "name email");

      if (!booking) {
        return res.status(404).json({
          success: false,
          message: "Booking not found",
        });
      }

      const venue: any = booking.venue;
      const owner: any = venue?.owner;
      const customer: any = booking.customer;

      const venueOwnerId = owner?._id
        ? String(owner._id)
        : String(venue?.owner || "");

      const currentUserId = String(req.user!.id);

      const bookingCustomerId = customer?._id
        ? String(customer._id)
        : String(booking.customer);

      const isOwner =
        req.user!.role === "owner" &&
        venueOwnerId === currentUserId;

      const isCustomerCancel =
        req.user!.role === "customer" &&
        bookingCustomerId === currentUserId &&
        status === "cancelled";

      const isAdmin = req.user!.role === "admin";

      if (!isOwner && !isCustomerCancel && !isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Not allowed to update this booking",
        });
      }

      // =====================================
      // OWNER MOBILE NUMBER VALIDATION
      // ACCEPT / REJECT REQUIRES SAVED NUMBER
      // =====================================

      if (isOwner && ["confirmed", "rejected"].includes(status)) {
        const ownerPhone = String(owner?.phone || "").trim();

        if (!/^[6-9]\d{9}$/.test(ownerPhone)) {
          return res.status(400).json({
            success: false,
            code: "OWNER_PHONE_REQUIRED",
            message:
              "Please save your 10-digit mobile number in My Profile before accepting or rejecting bookings.",
          });
        }
      }

      if (
        isOwner &&
        ["confirmed", "rejected"].includes(status) &&
        booking.status !== "pending"
      ) {
        return res.status(400).json({
          success: false,
          message: "This booking has already been processed",
        });
      }

      if (isCustomerCancel && booking.status !== "pending") {
        return res.status(400).json({
          success: false,
          message: "Only pending bookings can be cancelled",
        });
      }

      // Update only status to support older bookings without phone
      await Booking.updateOne(
        { _id: booking._id },
        { $set: { status } }
      );

      // =====================================
      // CUSTOMER CONFIRMATION EMAIL
      // OWNER CONTACT NUMBER IS INCLUDED
      // =====================================

      let customerEmailSent = false;

      if (isOwner && status === "confirmed" && customer?.email) {
        try {
          const eventDate = new Date(booking.eventDate);

          const ownerPhone = owner?.phone?.trim()
            ? `+91 ${owner.phone}`
            : "Not provided by venue owner";

          const emailHtml = `
            <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:25px;background:#f5f8f8;border-radius:12px;">

              <div style="background:#102A43;color:white;padding:22px;border-radius:10px;text-align:center;">
                <h1>Venuecart</h1>
                <p>Booking Confirmation</p>
              </div>

              <div style="background:white;padding:22px;margin-top:18px;border-radius:10px;">

                <h2 style="color:#0F766E;">Your Booking is Confirmed!</h2>

                <p>Hello ${customer.name || "Customer"},</p>

                <p>
                  Great news! Your booking request has been accepted
                  by the venue owner.
                </p>

                <h3>Booking Details</h3>

                <p><b>Booking ID:</b> ${booking.id}</p>
                <p><b>Venue:</b> ${venue?.name || "Venue"}</p>

                <p><b>Event Date:</b>
                  ${eventDate.toLocaleString("en-IN", {
                    dateStyle: "long",
                    timeStyle: "short",
                    timeZone: "Asia/Kolkata",
                  })}
                </p>

                <p><b>Event Type:</b> ${booking.eventType || "Other"}</p>
                <p><b>Guests:</b> ${booking.guests}</p>

                <p>
                  <b>Venue Owner Contact Number:</b>
                  ${ownerPhone}
                </p>

                <p>
                  <b>Booking Amount:</b>
                  ₹${Number(booking.amount).toLocaleString("en-IN")}
                </p>

                <p>
                  <b>Booking Status:</b>
                  <span style="color:green;font-weight:bold;">CONFIRMED</span>
                </p>

                <hr />

                <p>
                  You can contact the venue owner using the contact
                  number provided above for further coordination.
                </p>

                <p>
                  Thank you for choosing Venuecart!
                </p>

              </div>

              <p style="text-align:center;color:#82919D;font-size:12px;">
                Automated notification from Venuecart.
              </p>

            </div>
          `;

          await sendVenuecartEmail(
            customer.email,
            `Booking Confirmed - ${venue?.name || "Venuecart"}`,
            emailHtml
          );

          customerEmailSent = true;

          console.log(
            "Customer confirmation email sent with venue owner contact number"
          );

        } catch (emailError: any) {
          console.error(
            "Customer confirmation email failed:",
            emailError.message
          );
        }
      }

      const updatedBooking = await Booking.findById(booking._id)
        .populate({
          path: "venue",
          populate: {
            path: "owner",
            select: "name email phone",
          },
        })
        .populate("customer", "name email")
        .lean();

      return res.status(200).json({
        success: true,
        message: `Booking ${status} successfully`,
        customerEmailSent,
        booking: updatedBooking,
      });

    } catch (error: any) {
      console.error("Booking status error:", error);

      return res.status(500).json({
        success: false,
        message: error.message || "Unable to update booking status",
      });
    }
  }
);

export default router;
