
import dotenv from "dotenv";
dotenv.config();

import { connectDB } from "../config/db";
import User from "../models/User";
import bcrypt from "bcryptjs";

async function main() {
  await connectDB();

  const email = (
    process.env.ADMIN_EMAIL || "admin@venuecart.in"
  ).toLowerCase();

  const password = process.env.ADMIN_PASSWORD || "";

  if (password.length < 12) {
    throw new Error(
      "Set ADMIN_PASSWORD to at least 12 characters"
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await User.findOneAndUpdate(
    { email },
    {
      name: process.env.ADMIN_NAME || "Venuecart Admin",
      email,
      passwordHash,
      role: "admin",
      active: true
    },
    {
      upsert: true,
      new: true
    }
  );

  console.log(`Admin ready: ${email}`);
  process.exit(0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
