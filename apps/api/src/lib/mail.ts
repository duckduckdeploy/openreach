import nodemailer from "nodemailer";
import { env } from "../env";

/** Whether this install can send email (SMTP_URL). Without it, password reset links come from the command line. */
export const canSendMail = () => Boolean(env.SMTP_URL);

export async function sendMail(message: { to: string; subject: string; text: string }) {
  if (!env.SMTP_URL) throw new Error("SMTP_URL is not set");
  const transport = nodemailer.createTransport(env.SMTP_URL);
  try {
    await transport.sendMail({ from: env.MAIL_FROM, ...message });
  } finally {
    transport.close();
  }
}
