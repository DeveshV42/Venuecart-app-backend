
import mongoose, { Schema } from "mongoose";

const bookingSchema = new Schema(
  {
    customer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    venue: {
      type: Schema.Types.ObjectId,
      ref: "Venue",
      required: true,
    },

    eventDate: {
      type: Date,
      required: true,
    },

    eventType: {
      type: String,
      default: "Other",
    },

    guests: {
      type: Number,
      required: true,
    },

    // Customer contact number
    phone: {
      type: String,
      required: true,
      trim: true,
      match: /^[6-9]\d{9}$/,
    },

    notes: {
      type: String,
      default: "",
    },

    amount: {
      type: Number,
      required: true,
    },

    status: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "rejected",
        "cancelled",
        "completed",
      ],
      default: "pending",
    },

    paymentStatus: {
      type: String,
      enum: [
        "unpaid",
        "created",
        "paid",
        "failed",
        "refunded",
      ],
      default: "unpaid",
    },

    razorpayOrderId: {
      type: String,
      default: "",
    },

    razorpayPaymentId: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

bookingSchema.index({ venue: 1, eventDate: 1 });

export default mongoose.model("Booking", bookingSchema);
