
import mongoose, { Schema } from "mongoose";

const venueSchema = new Schema(
  {
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    ownerName: {
      type: String,
      trim: true,
      default: ""
    },

    ownerPhone: {
      type: String,
      trim: true,
      default: ""
    },

    ownerEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: ""
    },

    name: {
      type: String,
      required: true,
      trim: true
    },

    description: {
      type: String,
      default: ""
    },

    city: {
      type: String,
      required: true
    },

    address: {
      type: String,
      required: true
    },

    venueType: {
      type: String,
      default: "Banquet Hall"
    },

    capacity: {
      type: Number,
      required: true,
      min: 1
    },

    pricePerEvent: {
      type: Number,
      required: true,
      min: 0
    },

    amenities: [String],

    images: [String],

    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending"
    },

    rejectionReason: {
      type: String,
      default: ""
    }
  },
  {
    timestamps: true
  }
);

venueSchema.index({
  city: "text",
  name: "text",
  description: "text"
});

export default mongoose.model("Venue", venueSchema);
