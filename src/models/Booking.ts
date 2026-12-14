
import mongoose, { Schema } from "mongoose";

const emailTrackingSchema = new Schema(
  {
    from: { type: String, default: "" },
    to: { type: String, default: "" },
    subject: { type: String, default: "" },
    messageId: { type: String, default: "" },

    status: {
      type: String,
      enum: ["not_sent", "sent", "failed"],
      default: "not_sent"
    },

    sentAt: { type: Date, default: null },
    error: { type: String, default: "" }
  },
  { _id: false }
);

const bookingSchema = new Schema(
  {
    customer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    venue: {
      type: Schema.Types.ObjectId,
      ref: "Venue",
      required: true
    },

    eventDate: {
      type: Date,
      required: true
    },

    eventType: {
      type: String,
      default: "Other"
    },

    guests: {
      type: Number,
      required: true
    },

    phone: {
      type: String,
      required: true,
      trim: true,
      match: /^[6-9]\d{9}$/
    },

    notes: {
      type: String,
      default: ""
    },

    amount: {
      type: Number,
      required: true
    },

    status: {
      type: String,
      enum: ["pending", "confirmed", "rejected", "cancelled", "completed"],
      default: "pending"
    },

    paymentStatus: {
      type: String,
      enum: ["unpaid", "created", "paid", "failed", "refunded"],
      default: "unpaid"
    },

    razorpayOrderId: {
      type: String,
      default: ""
    },

    razorpayPaymentId: {
      type: String,
      default: ""
    },

    // Email notification tracking
    emailTracking: {
      ownerNotification: {
        type: emailTrackingSchema,
        default: () => ({})
      },

      customerConfirmation: {
        type: emailTrackingSchema,
        default: () => ({})
      }
    }
  },
  { timestamps: true }
);

bookingSchema.index({ venue: 1, eventDate: 1 });
bookingSchema.index({ customer: 1, createdAt: -1 });

export default mongoose.model("Booking", bookingSchema);
