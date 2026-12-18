
import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";

import Venue from "../models/Venue";
import User from "../models/User";

import {
  auth,
  allowRoles,
  AuthRequest
} from "../middleware/auth";

import { getRealtimeEmitter } from "../realtime/emitter";

const router = Router();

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

    console.log(
      `Realtime ${event} sent for venue: ${venueId}`
    );
  } catch (error: any) {
    console.error(
      `Realtime ${event} failed:`,
      error?.message || error
    );
  }
};

// ==========================================
// CLOUDINARY CONFIGURATION
// ==========================================

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true
});

// ==========================================
// MULTER CONFIGURATION
// ==========================================

const allowedMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp"
];

const imageUpload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 6
  },

  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.includes(file.mimetype)) {
      return callback(
        new Error("Only JPEG, PNG and WebP images are allowed.")
      );
    }

    callback(null, true);
  }
});

// ==========================================
// HANDLE MULTER ERRORS
// ==========================================

const handleImageUpload = (
  req: any,
  res: any,
  next: any
) => {
  imageUpload.array("images", 6)(req, res, (error: any) => {
    if (error) {
      return res.status(400).json({
        message: error.message || "Image upload failed."
      });
    }

    next();
  });
};

// ==========================================
// UPLOAD IMAGE TO CLOUDINARY
// ==========================================

const uploadToCloudinary = (
  file: Express.Multer.File
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: "venuecart/venues",
        resource_type: "image"
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }

        if (!result?.secure_url) {
          return reject(
            new Error("Cloudinary did not return an image URL.")
          );
        }

        resolve(result.secure_url);
      }
    );

    uploadStream.end(file.buffer);
  });
};

// ==========================================
// VENUE VALIDATION
// ==========================================

const venueSchema = z.object({
  name: z.string().trim().min(2),
  description: z.string().optional(),
  city: z.string().trim().min(2),
  address: z.string().trim().min(4),
  venueType: z.string().optional(),
  capacity: z.number().int().positive(),
  pricePerEvent: z.number().nonnegative(),
  amenities: z.array(z.string()).optional(),
  images: z.array(z.string().url()).optional()
});

// ==========================================
// NORMALIZE VALUES
// ==========================================

const normalizeValue = (value: unknown): string => {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
};

// ==========================================
// REMOVE DUPLICATE VENUES
// ==========================================

const removeDuplicateVenues = (venues: any[]) => {
  const unique = new Map<string, any>();

  for (const venue of venues) {
    const item =
      typeof venue.toObject === "function"
        ? venue.toObject()
        : venue;

    const key = [
      normalizeValue(item.name),
      normalizeValue(item.city),
      normalizeValue(item.address),
      normalizeValue(item.capacity),
      normalizeValue(item.pricePerEvent ?? item.price),
      normalizeValue(item.description)
    ].join("|");

    if (!unique.has(key)) {
      unique.set(key, item);
    }
  }

  return Array.from(unique.values());
};

// ==========================================
// POST: UPLOAD VENUE IMAGES TO CLOUDINARY
// ==========================================

router.post(
  "/upload",
  auth,
  allowRoles("owner"),
  handleImageUpload,
  async (req: AuthRequest, res) => {
    try {
      const files = (req as any).files as Express.Multer.File[];

      if (!files || files.length === 0) {
        return res.status(400).json({
          message: "Please select at least one image."
        });
      }

      if (
        !process.env.CLOUDINARY_CLOUD_NAME ||
        !process.env.CLOUDINARY_API_KEY ||
        !process.env.CLOUDINARY_API_SECRET
      ) {
        return res.status(500).json({
          message: "Cloudinary configuration is missing."
        });
      }

      const images = await Promise.all(
        files.map((file) => uploadToCloudinary(file))
      );

      console.log("CLOUDINARY IMAGES UPLOADED:", images);

      return res.status(201).json({
        message: "Images uploaded successfully.",
        images
      });

    } catch (error) {
      console.error("CLOUDINARY IMAGE UPLOAD ERROR:", error);

      return res.status(500).json({
        message: "Unable to upload images to Cloudinary."
      });
    }
  }
);

// ==========================================
// GET: BROWSE APPROVED VENUES
// ==========================================

router.get("/", async (req, res) => {
  try {
    const filter: any = {
      status: "approved"
    };

    if (req.query.city) {
      filter.city = new RegExp(String(req.query.city), "i");
    }

    if (req.query.q) {
      filter.$text = {
        $search: String(req.query.q)
      };
    }

    const venues = await Venue.find(filter)
      .select("-ownerName -ownerPhone -ownerEmail")
      .populate("owner", "name")
      .sort({ createdAt: -1 })
      .limit(200);

    return res.json(removeDuplicateVenues(venues));

  } catch (error) {
    console.error("GET VENUES ERROR:", error);

    return res.status(500).json({
      message: "Unable to fetch venues"
    });
  }
});

// ==========================================
// GET: OWNER'S VENUES
// ==========================================

router.get(
  "/mine",
  auth,
  allowRoles("owner"),
  async (req: AuthRequest, res) => {
    try {
      const venues = await Venue.find({
        owner: req.user!.id
      })
        .sort({ createdAt: -1 })
        .limit(200);

      return res.json(removeDuplicateVenues(venues));

    } catch (error) {
      console.error("GET MY VENUES ERROR:", error);

      return res.status(500).json({
        message: "Unable to fetch your venues"
      });
    }
  }
);

// ==========================================
// GET: SINGLE APPROVED VENUE
// ==========================================

router.get("/:id", async (req, res) => {
  try {
    const venue = await Venue.findOne({
      _id: req.params.id,
      status: "approved"
    })
      .select("-ownerName -ownerPhone -ownerEmail")
      .populate("owner", "name");

    if (!venue) {
      return res.status(404).json({
        message: "Venue not found"
      });
    }

    return res.json(venue);

  } catch (error) {
    console.error("GET VENUE ERROR:", error);

    return res.status(500).json({
      message: "Unable to fetch venue"
    });
  }
});

// ==========================================
// POST: CREATE VENUE
// ==========================================

router.post(
  "/",
  auth,
  allowRoles("owner"),
  async (req: AuthRequest, res) => {
    try {
      console.log("POST /api/venues reached");

      const parsed = venueSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          message: "Invalid venue details",
          errors: parsed.error.flatten()
        });
      }

      const owner = await User.findById(req.user!.id).select(
        "name email phone"
      );

      if (!owner) {
        return res.status(404).json({
          message: "Owner account not found"
        });
      }

      const venue = await Venue.create({
        ...parsed.data,

        owner: owner._id,
        ownerName: owner.name,
        ownerPhone: owner.phone || "",
        ownerEmail: owner.email,

        status: "pending"
      });

      console.log("VENUE CREATED:", {
        venueId: venue._id,
        ownerName: venue.ownerName,
        ownerPhone: venue.ownerPhone,
        ownerEmail: venue.ownerEmail,
        images: venue.images
      });

      // REALTIME: NEW VENUE SUBMISSION
      await emitVenueRealtime(
        "venue:created",
        String(venue._id),
        String(owner._id),
        "pending",
        [
          `owner:${owner._id}`,
          "admin"
        ]
      );

      return res.status(201).json({
        message: "Venue submitted successfully",
        venue
      });

    } catch (error) {
      console.error("CREATE VENUE ERROR:", error);

      return res.status(500).json({
        message: "Unable to create venue"
      });
    }
  }
);

// ==========================================
// PATCH: UPDATE VENUE
// ==========================================

router.patch(
  "/:id",
  auth,
  allowRoles("owner"),
  async (req: AuthRequest, res) => {
    try {
      const venue = await Venue.findOne({
        _id: req.params.id,
        owner: req.user!.id
      });

      if (!venue) {
        return res.status(404).json({
          message: "Venue not found"
        });
      }

      const parsed = venueSchema.partial().safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          message: "Invalid venue details",
          errors: parsed.error.flatten()
        });
      }

      Object.assign(venue, parsed.data, {
        status: "pending"
      });

      await venue.save();

      // REALTIME: VENUE UPDATED
      await emitVenueRealtime(
        "venue:updated",
        String(venue._id),
        String(venue.owner),
        String(venue.status),
        [
          `owner:${venue.owner}`,
          "admin",
          "customers"
        ]
      );

      return res.json({
        message: "Venue updated successfully",
        venue
      });

    } catch (error) {
      console.error("UPDATE VENUE ERROR:", error);

      return res.status(500).json({
        message: "Unable to update venue"
      });
    }
  }
);

// ==========================================
// DELETE: DELETE VENUE
// ==========================================

router.delete(
  "/:id",
  auth,
  allowRoles("owner"),
  async (req: AuthRequest, res) => {
    try {
      const deleted = await Venue.findOneAndDelete({
        _id: req.params.id,
        owner: req.user!.id
      });

      if (!deleted) {
        return res.status(404).json({
          message: "Venue not found"
        });
      }

      // REALTIME: VENUE DELETED
      await emitVenueRealtime(
        "venue:deleted",
        String(deleted._id),
        String(deleted.owner),
        "deleted",
        [
          `owner:${deleted.owner}`,
          "admin",
          "customers"
        ]
      );

      return res.json({
        message: "Venue deleted successfully"
      });

    } catch (error) {
      console.error("DELETE VENUE ERROR:", error);

      return res.status(500).json({
        message: "Unable to delete venue"
      });
    }
  }
);

export default router;
