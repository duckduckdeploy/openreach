import nodemailer from "nodemailer";
import { env } from "../env";

/** Whether this install can send email (SMTP_URL). Without it, password reset links come from the command line. */
export const canSendMail = () => Boolean(env.SMTP_URL);

const PER_ADDRESS_AN_HOUR = 5;
const ALL_A_DAY = 500;
const windows = { hour: 0, day: 0 };
const toAddress = new Map<string, number>();
let today = 0;

/** Anyone can type any address into the sign-up and reset forms: this keeps them from flooding an inbox or using up the mail quota. */
function withinLimits(to: string): boolean {
  const [hour, day] = [Math.floor(Date.now() / 3_600_000), Math.floor(Date.now() / 86_400_000)];
  if (windows.hour !== hour) toAddress.clear();
  if (windows.day !== day) today = 0;
  Object.assign(windows, { hour, day });
  const address = to.toLowerCase();
  const sent = toAddress.get(address) ?? 0;
  if (sent >= PER_ADDRESS_AN_HOUR || today >= ALL_A_DAY) return false;
  toAddress.set(address, sent + 1);
  today += 1;
  return true;
}

export async function sendMail(message: { to: string; subject: string; text: string }) {
  if (!env.SMTP_URL) throw new Error("SMTP_URL is not set");
  if (!withinLimits(message.to)) throw new Error("too many emails for now");
  const transport = nodemailer.createTransport(env.SMTP_URL);
  try {
    await transport.sendMail({ from: env.MAIL_FROM, ...message });
  } finally {
    transport.close();
  }
}
