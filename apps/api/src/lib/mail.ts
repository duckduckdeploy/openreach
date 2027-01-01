import nodemailer from "nodemailer";
import { env } from "../env";
import { AppError } from "./errors";

/** Whether this install can send email (SMTP_URL). Without it, password reset links come from the command line. */
export const canSendMail = () => Boolean(env.SMTP_URL);

const PER_ADDRESS_AN_HOUR = 5;
const ALL_A_DAY = 500;
/** Summaries stop here, so there is always room left for password resets and new accounts. */
const SUMMARIES_UNTIL = 350;
const windows = { hour: 0, day: 0 };
const toAddress = new Map<string, number>();
let today = 0;

/** Anyone can type any address into the sign-up and reset forms: this keeps them from flooding an inbox or using up the mail quota. */
function withinLimits(to: string, summary: boolean): boolean {
  const [hour, day] = [Math.floor(Date.now() / 3_600_000), Math.floor(Date.now() / 86_400_000)];
  if (windows.hour !== hour) toAddress.clear();
  if (windows.day !== day) today = 0;
  Object.assign(windows, { hour, day });
  // Counted apart, so trying out the summary never holds back a password reset.
  const address = `${summary ? "summary " : ""}${to.toLowerCase()}`;
  const sent = toAddress.get(address) ?? 0;
  if (sent >= PER_ADDRESS_AN_HOUR || today >= (summary ? SUMMARIES_UNTIL : ALL_A_DAY)) return false;
  toAddress.set(address, sent + 1);
  today += 1;
  return true;
}

export async function sendMail({ summary = false, ...message }: { to: string; subject: string; text: string; summary?: boolean }) {
  if (!env.SMTP_URL) throw new Error("SMTP_URL is not set");
  if (!withinLimits(message.to, summary)) throw new AppError(429, "too_many_emails", "Too many emails for now. Try again in an hour.");
  const transport = nodemailer.createTransport(env.SMTP_URL);
  try {
    await transport.sendMail({ from: env.MAIL_FROM, ...message });
  } finally {
    transport.close();
  }
}
