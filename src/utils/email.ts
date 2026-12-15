
import dotenv from "dotenv";
import nodemailer from "nodemailer";

dotenv.config();

function createTransporter() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.replace(/\s/g, "");

  if (!user || !pass) {
    throw new Error("SMTP_USER or SMTP_PASS is missing");
  }

  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 30000,
  });
}

export async function verifyEmailConnection(): Promise<boolean> {
  const transporter = createTransporter();

  try {
    await transporter.verify();
    console.log("SMTP connection verified successfully");
    return true;
  } finally {
    transporter.close();
  }
}

export async function sendVenuecartEmail(
  to: string,
  subject: string,
  html: string
) {
  const transporter = createTransporter();

  try {
    const from = process.env.SMTP_USER!.trim();

    const result = await transporter.sendMail({
      from: {
        name: "Venuecart",
        address: from,
      },
      to,
      subject,
      html,
    });

    const tracking = {
      from,
      to,
      subject,
      messageId: result.messageId,
      accepted: result.accepted.map(String),
      rejected: result.rejected.map(String),
      response: result.response,
      status: result.accepted.length > 0 ? "sent" : "failed",
      sentAt: new Date(),
    };

    console.log("Venuecart email tracking:", tracking);

    return tracking;
  } catch (error: any) {
    console.error(
      "Venuecart email failed:",
      error?.message || error
    );

    throw error;
  } finally {
    transporter.close();
  }
}
