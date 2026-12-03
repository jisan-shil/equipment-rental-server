import { Router } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { col } from "../db.js";
import {
  verifyToken,
  verifyRenter,
  verifyOwner,
  verifyAdmin,
} from "../middleware/auth.js";

const router = Router();

const getStripe = () => new Stripe(process.env.STRIPE_SECRET_KEY);
const clientUrl = () =>
  (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();

const DAY = 24 * 60 * 60 * 1000;
const HOLD = "awaiting_payment"; // draft booking, not shown in any list
const STATUSES = ["confirmed", "completed", "cancelled"];

const parseDate = (s) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return isNaN(d) ? null : d;
};

// total = price x rental units (days / weeks / months) x quantity
function calcTotal(price, rentalType, start, end, quantity) {
  const days = Math.round((end - start) / DAY) + 1;
  const units =
    rentalType === "Weekly"
      ? Math.ceil(days / 7)
      : rentalType === "Monthly"
      ? Math.ceil(days / 30)
      : days;
  return { days, units, total: Math.round(price * units * quantity * 100) / 100 };
}

async function bookedQuantity(equipmentId, start, end) {
  const bookings = await col("bookings");
  const rows = await bookings
    .aggregate([
      {
        $match: {
          equipmentId,
          bookingStatus: "confirmed",
          startDate: { $lte: end },
          endDate: { $gte: start },
        },
      },
      { $group: { _id: null, qty: { $sum: "$quantity" } } },
    ])
    .toArray();
  return rows[0]?.qty || 0;
}

// GET /bookings/availability?equipmentId=&startDate=&endDate=
router.get("/availability", verifyToken, async (req, res) => {
  const { equipmentId, startDate, endDate } = req.query;
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!ObjectId.isValid(equipmentId) || !start || !end) {
    return res.status(400).json({ message: "Invalid query" });
  }
  const equipment = await col("equipment");
  const item = await equipment.findOne({ _id: new ObjectId(equipmentId) });
  if (!item) return res.status(404).json({ message: "Equipment not found" });
  const booked = await bookedQuantity(item._id, start, end);
  res.json({ available: Math.max(item.quantity - booked, 0) });
});

// POST /bookings/checkout  -> { url } (Stripe Checkout)
router.post("/checkout", verifyToken, verifyRenter, async (req, res) => {
  try {
    const {
      equipmentId, startDate, endDate, quantity,
      contactNumber, deliveryAddress, notes = "",
    } = req.body;

    if (!ObjectId.isValid(equipmentId)) {
      return res.status(400).json({ message: "Invalid equipment id" });
    }
    const start = parseDate(startDate);
    const end = parseDate(endDate);
    const qty = Number(quantity);
    if (!start || !end) {
      return res.status(400).json({ message: "Valid start and end dates are required" });
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (start < today) {
      return res.status(400).json({ message: "Start date cannot be in the past" });
    }
    if (end < start) {
      return res.status(400).json({ message: "End date must be after start date" });
    }
    if (!Number.isInteger(qty) || qty < 1) {
      return res.status(400).json({ message: "Quantity must be at least 1" });
    }
    if (!String(contactNumber || "").trim() || !String(deliveryAddress || "").trim()) {
      return res.status(400).json({ message: "Contact number and delivery address are required" });
    }

    const equipment = await col("equipment");
    const item = await equipment.findOne({
      _id: new ObjectId(equipmentId),
      status: "approved",
    });
    if (!item) return res.status(404).json({ message: "Equipment not found" });
    if (item.owner.email === req.user.email) {
      return res.status(400).json({ message: "You cannot rent your own equipment" });
    }

    const booked = await bookedQuantity(item._id, start, end);
    const left = item.quantity - booked;
    if (qty > left) {
      return res.status(400).json({
        message: left > 0
          ? `Only ${left} unit(s) available for these dates`
          : "Not available for these dates",
      });
    }

    const { total } = calcTotal(item.price, item.rentalType, start, end, qty);

    const bookings = await col("bookings");
    const { insertedId } = await bookings.insertOne({
      equipmentId: item._id,
      equipmentName: item.name,
      equipmentImage: item.image,
      ownerEmail: item.owner.email,
      ownerName: item.owner.name,
      customer: {
        id: req.user.id,
        name: req.user.name,
        email: req.user.email,
        image: req.user.image,
      },
      startDate: start,
      endDate: end,
      quantity: qty,
      contactNumber: String(contactNumber).trim(),
      deliveryAddress: String(deliveryAddress).trim(),
      notes: String(notes).trim(),
      totalAmount: total,
      paymentStatus: "unpaid",
      bookingStatus: HOLD,
      createdAt: new Date(),
    });

    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: req.user.email,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: item.name,
              description: `Rental: ${startDate} to ${endDate} x ${qty}`,
              ...(item.image?.startsWith("https") ? { images: [item.image] } : {}),
            },
            unit_amount: Math.round(total * 100),
          },
          quantity: 1,
        },
      ],
      metadata: { bookingId: insertedId.toString() },
      success_url: `${clientUrl()}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl()}/payment/cancel`,
    });

    await bookings.updateOne({ _id: insertedId }, { $set: { sessionId: session.id } });
    res.json({ url: session.url });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Could not start payment" });
  }
});

// POST /bookings/confirm  body: { sessionId }
router.post("/confirm", verifyToken, verifyRenter, async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ message: "sessionId is required" });

    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    const bookingId = session.metadata?.bookingId;
    if (session.payment_status !== "paid" || !ObjectId.isValid(bookingId)) {
      return res.status(400).json({ message: "Payment not completed" });
    }

    const bookings = await col("bookings");
    const booking = await bookings.findOne({ _id: new ObjectId(bookingId) });
    if (!booking || booking.customer.email !== req.user.email) {
      return res.status(404).json({ message: "Booking not found" });
    }
    if (booking.paymentStatus === "paid") return res.json(booking);

    const updated = await bookings.findOneAndUpdate(
      { _id: booking._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          bookingStatus: "confirmed",
          transactionId: session.payment_intent,
          paidAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    if (updated) {
      const payments = await col("payments");
      await payments.insertOne({
        bookingId: updated._id,
        equipmentId: updated.equipmentId,
        equipmentName: updated.equipmentName,
        customerEmail: updated.customer.email,
        ownerEmail: updated.ownerEmail,
        amount: updated.totalAmount,
        currency: "usd",
        transactionId: session.payment_intent,
        sessionId: session.id,
        status: "paid",
        createdAt: new Date(),
      });
    }
    res.json(updated || (await bookings.findOne({ _id: booking._id })));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Could not confirm payment" });
  }
});

// GET /bookings/my?page=&limit=   (customer, paginated)
router.get("/my", verifyToken, verifyRenter, async (req, res) => {
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 50);
  const filter = { "customer.email": req.user.email, bookingStatus: { $ne: HOLD } };
  const bookings = await col("bookings");
  const total = await bookings.countDocuments(filter);
  const items = await bookings
    .find(filter)
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .toArray();
  res.json({ items, total, page, pages: Math.ceil(total / limit) || 1 });
});

// GET /bookings/owner   (rentals of the owner's equipment)
router.get("/owner", verifyToken, verifyOwner, async (req, res) => {
  const bookings = await col("bookings");
  const items = await bookings
    .find({ ownerEmail: req.user.email, bookingStatus: { $ne: HOLD } })
    .sort({ createdAt: -1 })
    .toArray();
  res.json(items);
});

// GET /bookings/admin   (all rentals)
router.get("/admin", verifyToken, verifyAdmin, async (req, res) => {
  const bookings = await col("bookings");
  const items = await bookings
    .find({ bookingStatus: { $ne: HOLD } })
    .sort({ createdAt: -1 })
    .toArray();
  res.json(items);
});

// PATCH /bookings/:id/status  (admin) body: { status }
router.patch("/:id/status", verifyToken, verifyAdmin, async (req, res) => {
  const { status } = req.body;
  if (!ObjectId.isValid(req.params.id) || !STATUSES.includes(status)) {
    return res.status(400).json({ message: "Invalid id or status" });
  }
  const bookings = await col("bookings");
  const result = await bookings.updateOne(
    { _id: new ObjectId(req.params.id) },
    { $set: { bookingStatus: status } }
  );
  res.json({ modifiedCount: result.modifiedCount });
});

export default router;