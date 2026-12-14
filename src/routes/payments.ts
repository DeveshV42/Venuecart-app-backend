
import { Router } from "express";
import crypto from "crypto";
import Razorpay from "razorpay";
import {
  auth,
  allowRoles,
  AuthRequest
} from "../middleware/auth";
import Booking from "../models/Booking";

const router = Router();

function razorpayClient() {
  if (
    !process.env.RAZORPAY_KEY_ID ||
    !process.env.RAZORPAY_KEY_SECRET
  ) {
    throw new Error("Razorpay keys are not configured");
  }

  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
  });
}

// Create payment order
router.post(
  "/order",
  auth,
  allowRoles("customer"),
  async (req: AuthRequest, res) => {
    try {
      const booking = await Booking.findOne({
        _id: req.body.bookingId,
        customer: req.user!.id
      });

      if (!booking) {
        return res.status(404).json({
          message: "Booking not found"
        });
      }

      if (
        booking.status === "rejected" ||
        booking.status === "cancelled"
      ) {
        return res.status(400).json({
          message: "Booking is not payable"
        });
      }

      const order = await razorpayClient().orders.create({
        amount: Math.round(booking.amount * 100),
        currency: "INR",
        receipt: `vc_${booking.id}`,
        notes: {
          bookingId: booking.id
        }
      });

      booking.razorpayOrderId = order.id;
      booking.paymentStatus = "created";
      await booking.save();

      res.json({
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID
      });
    } catch (error: any) {
      res.status(500).json({
        message: error.message || "Payment order failed"
      });
    }
  }
);

// Verify payment signature
router.post(
  "/verify",
  auth,
  allowRoles("customer"),
  async (req: AuthRequest, res) => {
    const {
      bookingId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    } = req.body;

    const booking = await Booking.findOne({
      _id: bookingId,
      customer: req.user!.id
    });

    if (
      !booking ||
      booking.razorpayOrderId !== razorpay_order_id
    ) {
      return res.status(400).json({
        message: "Invalid payment order"
      });
    }

    const expected = crypto
      .createHmac(
        "sha256",
        process.env.RAZORPAY_KEY_SECRET || ""
      )
      .update(
        `${razorpay_order_id}|${razorpay_payment_id}`
      )
      .digest("hex");

    const received = String(razorpay_signature || "");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(
        Buffer.from(expected),
        Buffer.from(received)
      )
    ) {
      booking.paymentStatus = "failed";
      await booking.save();

      return res.status(400).json({
        message: "Payment signature verification failed"
      });
    }

    booking.razorpayPaymentId = razorpay_payment_id;
    booking.paymentStatus = "paid";

    await booking.save();

    res.json({
      message: "Payment verified",
      booking
    });
  }
);

export default router;
