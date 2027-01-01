/** The user's own calendar day, "2027-01-31", `plus` days from now. Follow-ups are days, so they never shift with the time zone. */
export function localDay(plus = 0, now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + plus);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** "Jan 31, 2027" for a calendar day, whatever the time zone. */
export function showDay(day: string | null | undefined): string {
  if (!day) return "—";
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year as number, (month as number) - 1, date).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** The first and last day of the month before this one. */
export function lastMonth(now = new Date()): { from: string; to: string } {
  return { from: localDay(0, new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: localDay(0, new Date(now.getFullYear(), now.getMonth(), 0)) };
}
