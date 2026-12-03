import cron from "node-cron";
import { col } from "./db.js";
import { sendBookingCompletedEmails } from "./utils/mailer.js";

// Marks confirmed bookings as completed after the end date, emails both
// sides, and removes unpaid draft bookings older than 24 hours.
export async function runBookingUpdate() {
  const bookings = await col("bookings");
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const due = await bookings
    .find({ bookingStatus: "confirmed", endDate: { $lt: today } })
    .toArray();

  let completed = 0;
  for (const b of due) {
    const updated = await bookings.findOneAndUpdate(
      { _id: b._id, bookingStatus: "confirmed" },
      { $set: { bookingStatus: "completed", completedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (updated) {
      completed++;
      await sendBookingCompletedEmails(updated);
    }
  }

  const stale = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const removed = await bookings.deleteMany({
    bookingStatus: "awaiting_payment",
    createdAt: { $lt: stale },
  });

  return { completed, removedDrafts: removed.deletedCount };
}

export function startCron() {
  cron.schedule(
    "5 0 * * *",
    async () => {
      try {
        console.log("Cron result:", await runBookingUpdate());
      } catch (e) {
        console.error("Cron failed:", e);
      }
    },
    { timezone: "Asia/Dhaka" }
  );
  console.log("node-cron scheduled: booking status update daily at 00:05");
}