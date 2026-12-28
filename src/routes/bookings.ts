
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";

import Booking from "../models/Booking";
import Venue from "../models/Venue";


import {
  auth,
  allowRoles,
  AuthRequest,
} from "../middleware/auth";

import { sendVenuecartEmail } from "../utils/email";
import { getRealtimeEmitter } from "../realtime/emitter";

const router = Router();

type EmailStatus = "not_sent" | "sent" | "failed";

const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });

const saveEmailTracking = async (
  bookingId: mongoose.Types.ObjectId | string,
  type: "ownerNotification" | "customerConfirmation",
  details: {
    from?: string;
    to?: string;
    subject?: string;
    messageId?: string;
    status: EmailStatus;
    sentAt?: Date | null;
    error?: string;
  }
) => {
  await Booking.updateOne(
    { _id: bookingId },
    {
      $set: {
        [`emailTracking.${type}`]: {
          from: details.from || "",
          to: details.to || "",
          subject: details.subject || "",
          messageId: details.messageId || "",
          status: details.status,
          sentAt: details.sentAt || null,
          error: details.error || "",
        },
      },
    }
  );
};

const formatEventDate = (date: Date) =>
  date.toLocaleString("en-IN", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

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

      if (!mongoose.Types.ObjectId.isValid(parsed.data.venueId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid venue ID",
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

      // =====================================
      // REALTIME: NEW BOOKING NOTIFICATION
      // =====================================

      try {
        const ownerId = owner?._id
          ? String(owner._id)
          : String(venue.owner);

        const emitter = await getRealtimeEmitter();

        const eventData = {
          bookingId: String(booking._id),
          status: "pending",
        };

        if (ownerId) {
          emitter
            .to(`owner:${ownerId}`)
            .emit("booking:new", eventData);
        }

        emitter
          .to("admin")
          .emit("booking:new", eventData);

        console.log("Realtime new booking event sent");
      } catch (realtimeError: any) {
        console.error(
          "Realtime booking notification failed:",
          realtimeError?.message || realtimeError
        );
      }

      let emailSent = false;

      const ownerEmail = String(owner?.email || "").trim();
      const ownerSubject = `New Booking Request - ${venue.name}`;

      if (!ownerEmail) {
        await saveEmailTracking(booking._id, "ownerNotification", {
          status: "failed",
          error: "Owner email address is not available",
        });
      } else {
        try {
          const emailHtml = `
            <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:25px;background:#f5f8f8;border-radius:12px;">
              <div style="background:#102A43;color:white;padding:22px;border-radius:10px;text-align:center;">
                <h1>Venuecart</h1>
                <p>New Booking Request</p>
              </div>
              <div style="background:white;padding:22px;margin-top:18px;border-radius:10px;">
                <h2 style="color:#0F766E;">New Booking Received!</h2>
                <p>Hello ${escapeHtml(owner.name || "Venue Owner")},</p>
                <p>A customer has submitted a booking request.</p>
                <h3>Booking Details</h3>
                <p><b>Booking ID:</b> ${booking.id}</p>
                <p><b>Venue:</b> ${escapeHtml(venue.name)}</p>
                <p><b>Customer:</b> ${escapeHtml(customer?.name || "Customer")}</p>
                <p><b>Customer Email:</b> ${escapeHtml(customer?.email || "Not available")}</p>
                <p><b>Customer Contact:</b> +91 ${escapeHtml(booking.phone)}</p>
                <p><b>Event Date:</b> ${escapeHtml(formatEventDate(eventDate))}</p>
                <p><b>Event Type:</b> ${escapeHtml(parsed.data.eventType || "Not specified")}</p>
                <p><b>Guests:</b> ${parsed.data.guests}</p>
                <p><b>Amount:</b> ₹${Number(venue.pricePerEvent).toLocaleString("en-IN")}</p>
                <p><b>Notes:</b> ${escapeHtml(parsed.data.notes || "No additional notes")}</p>
                <p><b>Status:</b> Pending</p>
                <hr />
                <p>Please log in to your Venuecart owner account to review this booking.</p>
              </div>
              <p style="text-align:center;color:#82919D;font-size:12px;">
                Automated notification from Venuecart.
              </p>
            </div>
          `;

          const emailResult: any = await sendVenuecartEmail(
            ownerEmail,
            ownerSubject,
            emailHtml
          );

          emailSent = true;

          await saveEmailTracking(booking._id, "ownerNotification", {
            from: process.env.SMTP_USER?.trim() || "",
            to: ownerEmail,
            subject: ownerSubject,
            messageId: emailResult?.messageId || "",
            status: "sent",
            sentAt: new Date(),
          });

          console.log("Owner booking notification email sent successfully");
        } catch (emailError: any) {
          console.error("Booking email failed:", emailError?.message || emailError);

          await saveEmailTracking(booking._id, "ownerNotification", {
            from: process.env.SMTP_USER?.trim() || "",
            to: ownerEmail,
            subject: ownerSubject,
            status: "failed",
            error: emailError?.message || "Email sending failed",
          }).catch((trackingError) => {
            console.error("Unable to save owner email tracking:", trackingError);
          });
        }
      }

      const updatedBooking = await Booking.findById(booking._id)
        .populate("venue")
        .populate("customer", "name email");

      return res.status(201).json({
        success: true,
        message: "Booking request submitted successfully",
        emailSent,
        booking: updatedBooking,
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
    } catch (error) {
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
    } catch (error) {
      console.error("Owner bookings error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load owner bookings",
      });
    }
  }
);

// =====================================
// ADMIN: FETCH ALL BOOKINGS
// GET /api/bookings/admin
// =====================================

router.get(
  "/admin",
  auth,
  allowRoles("admin"),
  async (_req: AuthRequest, res) => {
    try {
      const bookings = await Booking.find()
        .populate("customer", "name email phone")
        .populate({
          path: "venue",
          select: "name city address venueType pricePerEvent owner",
          populate: {
            path: "owner",
            select: "name email phone role",
          },
        })
        .sort({ createdAt: -1 })
        .lean();

      const formattedBookings = bookings.map((booking: any) => ({
        _id: booking._id,
        bookingId: String(booking._id),

        customer: {
          name: booking.customer?.name || "Customer unavailable",
          email: booking.customer?.email || "Not available",
          phone: booking.phone || booking.customer?.phone || "",
        },

        venue: {
          name: booking.venue?.name || "Venue unavailable",
          city: booking.venue?.city || "",
          address: booking.venue?.address || "",
        },

        owner: {
          name: booking.venue?.owner?.name || "Owner unavailable",
          email: booking.venue?.owner?.email || "Not available",
          phone: booking.venue?.owner?.phone || "",
        },

        eventDate: booking.eventDate,
        eventType: booking.eventType,
        guests: booking.guests,
        amount: booking.amount,
        status: booking.status,
        paymentStatus: booking.paymentStatus,

        emailTracking: booking.emailTracking || {
          ownerNotification: { status: "not_sent" },
          customerConfirmation: { status: "not_sent" },
        },

        razorpayOrderId: booking.razorpayOrderId,
        razorpayPaymentId: booking.razorpayPaymentId,

        notes: booking.notes,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
      }));

      return res.status(200).json({
        success: true,
        total: formattedBookings.length,
        bookings: formattedBookings,
      });
    } catch (error) {
      console.error("ADMIN BOOKINGS ERROR:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to fetch admin bookings",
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
      const bookingId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;

      if (!bookingId || !mongoose.Types.ObjectId.isValid(bookingId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid booking ID",
        });
      }

      const status = String(req.body?.status || "").toLowerCase();

      if (!["confirmed", "rejected", "cancelled", "completed"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status",
        });
      }

      const booking = await Booking.findById(bookingId)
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
        (isOwner || isAdmin) &&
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

      await Booking.updateOne(
        { _id: booking._id },
        { $set: { status } }
      );

      // =====================================
      // REALTIME: BOOKING STATUS NOTIFICATION
      // =====================================

      try {
        const emitter = await getRealtimeEmitter();

        const eventData = {
          bookingId: String(booking._id),
          status,
        };

        emitter
          .to(`customer:${bookingCustomerId}`)
          .emit("booking:updated", eventData);

        if (venueOwnerId) {
          emitter
            .to(`owner:${venueOwnerId}`)
            .emit("booking:updated", eventData);
        }

        emitter
          .to("admin")
          .emit("booking:updated", eventData);

        console.log("Realtime booking status event sent");
      } catch (realtimeError: any) {
        console.error(
          "Realtime status notification failed:",
          realtimeError?.message || realtimeError
        );
      }

      let customerEmailSent = false;

      if (isOwner && status === "confirmed") {
        const customerEmail = String(customer?.email || "").trim();
        const customerSubject =
          `Booking Confirmed - ${venue?.name || "Venuecart"}`;

        if (!customerEmail) {
          await saveEmailTracking(booking._id, "customerConfirmation", {
            status: "failed",
            error: "Customer email address is not available",
          });
        } else {
          try {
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
                  <p>Hello ${escapeHtml(customer?.name || "Customer")},</p>
                  <p>Great news! Your booking request has been accepted by the venue owner.</p>
                  <h3>Booking Details</h3>
                  <p><b>Booking ID:</b> ${booking.id}</p>
                  <p><b>Venue:</b> ${escapeHtml(venue?.name || "Venue")}</p>
                  <p><b>Event Date:</b> ${escapeHtml(formatEventDate(new Date(booking.eventDate)))}</p>
                  <p><b>Event Type:</b> ${escapeHtml(booking.eventType || "Other")}</p>
                  <p><b>Guests:</b> ${booking.guests}</p>
                  <p><b>Venue Owner Contact Number:</b> ${escapeHtml(ownerPhone)}</p>
                  <p><b>Booking Amount:</b> ₹${Number(booking.amount).toLocaleString("en-IN")}</p>
                  <p><b>Booking Status:</b> <span style="color:green;font-weight:bold;">CONFIRMED</span></p>
                  <hr />
                  <p>You can contact the venue owner using the number above for further coordination.</p>
                  <p>Thank you for choosing Venuecart!</p>
                </div>
                <p style="text-align:center;color:#82919D;font-size:12px;">
                  Automated notification from Venuecart.
                </p>
              </div>
            `;

            const emailResult: any = await sendVenuecartEmail(
              customerEmail,
              customerSubject,
              emailHtml
            );

            customerEmailSent = true;

            await saveEmailTracking(booking._id, "customerConfirmation", {
              from: process.env.SMTP_USER?.trim() || "",
              to: customerEmail,
              subject: customerSubject,
              messageId: emailResult?.messageId || "",
              status: "sent",
              sentAt: new Date(),
            });

            console.log("Customer confirmation email sent successfully");
          } catch (emailError: any) {
            console.error(
              "Customer confirmation email failed:",
              emailError?.message || emailError
            );

            await saveEmailTracking(booking._id, "customerConfirmation", {
              from: process.env.SMTP_USER?.trim() || "",
              to: customerEmail,
              subject: customerSubject,
              status: "failed",
              error: emailError?.message || "Email sending failed",
            }).catch((trackingError) => {
              console.error("Unable to save customer email tracking:", trackingError);
            });
          }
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
        message: error?.message || "Unable to update booking status",
      });
    }
  }
);

export default router;
