import { Router } from "express";
import { col } from "../db.js";
import {
  verifyToken,
  verifyRenter,
  verifyOwner,
  verifyAdmin,
} from "../middleware/auth.js";

const router = Router();
const HOLD = "awaiting_payment";
const notHold = { bookingStatus: { $ne: HOLD } };

function lastMonths(n = 6) {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({
      key: d.toISOString().slice(0, 7),
      label: d.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
    });
  }
  return out;
}

async function monthly(collectionName, match, sumField) {
  const months = lastMonths();
  const c = await col(collectionName);
  const group = {
    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
    count: { $sum: 1 },
  };
  if (sumField) group.total = { $sum: `$${sumField}` };
  const rows = await c
    .aggregate([
      { $match: { ...match, createdAt: { $gte: new Date(`${months[0].key}-01T00:00:00.000Z`) } } },
      { $group: group },
    ])
    .toArray();
  const map = Object.fromEntries(rows.map((r) => [r._id, r]));
  return months.map((m) => ({
    month: m.label,
    count: map[m.key]?.count || 0,
    total: map[m.key]?.total || 0,
  }));
}

async function sumOf(name, match, field) {
  const c = await col(name);
  const r = await c
    .aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: `$${field}` } } }])
    .toArray();
  return r[0]?.t || 0;
}

// GET /analytics/admin
router.get("/admin", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const users = await col("user");
    const equipment = await col("equipment");
    const bookings = await col("bookings");

    const [
      totalUsers, totalEquipment, totalBookings, pendingApprovals,
      completedRentals, totalRevenue, bookingMonths, revenueMonths,
      byCategory, byStatus,
    ] = await Promise.all([
      users.countDocuments(),
      equipment.countDocuments(),
      bookings.countDocuments(notHold),
      equipment.countDocuments({ status: "pending" }),
      bookings.countDocuments({ bookingStatus: "completed" }),
      sumOf("payments", {}, "amount"),
      monthly("bookings", notHold),
      monthly("payments", {}, "amount"),
      equipment
        .aggregate([{ $group: { _id: "$category", value: { $sum: 1 } } }])
        .toArray(),
      bookings
        .aggregate([{ $match: notHold }, { $group: { _id: "$bookingStatus", value: { $sum: 1 } } }])
        .toArray(),
    ]);

    res.json({
      totalUsers, totalEquipment, totalBookings, pendingApprovals,
      completedRentals, totalRevenue,
      monthlyBookings: bookingMonths.map((m, i) => ({
        month: m.month,
        bookings: m.count,
        revenue: revenueMonths[i].total,
      })),
      byCategory: byCategory.map((c) => ({ name: c._id, value: c.value })),
      byStatus: byStatus.map((s) => ({ name: s._id, value: s.value })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Failed to load analytics" });
  }
});

// GET /analytics/owner
router.get("/owner", verifyToken, verifyOwner, async (req, res) => {
  try {
    const email = req.user.email;
    const equipment = await col("equipment");
    const bookings = await col("bookings");

    const [
      totalEquipment, approvedEquipment, totalBookings, completedRentals,
      totalEarnings, earningMonths,
    ] = await Promise.all([
      equipment.countDocuments({ "owner.email": email }),
      equipment.countDocuments({ "owner.email": email, status: "approved" }),
      bookings.countDocuments({ ownerEmail: email, ...notHold }),
      bookings.countDocuments({ ownerEmail: email, bookingStatus: "completed" }),
      sumOf("payments", { ownerEmail: email }, "amount"),
      monthly("payments", { ownerEmail: email }, "amount"),
    ]);

    res.json({
      totalEquipment, approvedEquipment, totalBookings, completedRentals,
      totalEarnings,
      monthlyEarnings: earningMonths.map((m) => ({
        month: m.month,
        earnings: m.total,
        rentals: m.count,
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Failed to load analytics" });
  }
});

// GET /analytics/customer
router.get("/customer", verifyToken, verifyRenter, async (req, res) => {
  try {
    const email = req.user.email;
    const bookings = await col("bookings");
    const favorites = await col("favorites");

    const [totalRentals, activeRentals, totalSpent, favoriteCount, spendMonths] =
      await Promise.all([
        bookings.countDocuments({ "customer.email": email, ...notHold }),
        bookings.countDocuments({ "customer.email": email, bookingStatus: "confirmed" }),
        sumOf("payments", { customerEmail: email }, "amount"),
        favorites.countDocuments({ userEmail: email }),
        monthly("payments", { customerEmail: email }, "amount"),
      ]);

    res.json({
      totalRentals, activeRentals, totalSpent, favoriteCount,
      monthlySpending: spendMonths.map((m) => ({ month: m.month, spent: m.total })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Failed to load analytics" });
  }
});

export default router;