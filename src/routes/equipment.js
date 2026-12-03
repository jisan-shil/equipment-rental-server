import { Router } from "express";
import { ObjectId } from "mongodb";
import { col } from "../db.js";
import {
  verifyToken,
  verifyOwner,
  verifyAdmin,
} from "../middleware/auth.js";

const router = Router();

const CATEGORIES = [
  "Construction Equipment",
  "Photography Equipment",
  "Vehicles & Transportation",
  "Agriculture Equipment",
  "Electronics",
  "Event Equipment",
];
const RENTAL_TYPES = ["Daily", "Weekly", "Monthly"];
const STATUSES = ["pending", "approved", "rejected"];

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isValidId = (id) => ObjectId.isValid(id);

function buildPayload(body) {
  const required = [
    "name", "description", "category", "location", "rentalType",
    "condition", "brand", "model", "image", "terms",
  ];
  for (const f of required) {
    if (!body[f] || !String(body[f]).trim()) {
      return { error: `${f} is required` };
    }
  }
  const price = Number(body.price);
  const quantity = Number(body.quantity);
  if (!(price > 0)) return { error: "price must be greater than 0" };
  if (!Number.isInteger(quantity) || quantity < 0) {
    return { error: "quantity must be a whole number (0 or more)" };
  }
  if (!CATEGORIES.includes(body.category)) {
    return { error: "invalid category" };
  }
  if (!RENTAL_TYPES.includes(body.rentalType)) {
    return { error: "invalid rental type" };
  }
  const data = { price, quantity };
  for (const f of required) data[f] = String(body[f]).trim();
  return { data };
}

// ---------- PUBLIC ----------

// GET /equipment?search=&category=&rentalType=&minPrice=&maxPrice=&availability=&sort=&page=&limit=
router.get("/", async (req, res) => {
  try {
    const {
      search = "",
      category,
      rentalType,
      minPrice,
      maxPrice,
      availability,
      sort = "newest",
    } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 9, 1), 50);

    const filter = { status: "approved" };

    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [{ name: rx }, { location: rx }, { category: rx }];
    }
    if (category) filter.category = category;
    if (rentalType) filter.rentalType = rentalType;
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice) filter.price.$gte = Number(minPrice);
      if (maxPrice) filter.price.$lte = Number(maxPrice);
    }
    if (availability === "available") filter.quantity = { $gt: 0 };
    if (availability === "unavailable") filter.quantity = { $lte: 0 };

    const sortMap = {
      "price-asc": { price: 1 },
      "price-desc": { price: -1 },
      newest: { createdAt: -1 },
    };

    const equipment = await col("equipment");
    const total = await equipment.countDocuments(filter);
    const items = await equipment
      .find(filter)
      .sort(sortMap[sort] || sortMap.newest)
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    res.json({ items, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (e) {
    res.status(500).json({ message: "Failed to load equipment" });
  }
});

// GET /equipment/featured  (6 approved items, MongoDB limit)
router.get("/featured", async (req, res) => {
  try {
    const equipment = await col("equipment");
    const items = await equipment
      .find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();
    res.json(items);
  } catch (e) {
    res.status(500).json({ message: "Failed to load featured equipment" });
  }
});

// ---------- OWNER ----------

// GET /equipment/owner/mine
router.get("/owner/mine", verifyToken, verifyOwner, async (req, res) => {
  const equipment = await col("equipment");
  const items = await equipment
    .find({ "owner.email": req.user.email })
    .sort({ createdAt: -1 })
    .toArray();
  res.json(items);
});

// POST /equipment
router.post("/", verifyToken, verifyOwner, async (req, res) => {
  const { data, error } = buildPayload(req.body);
  if (error) return res.status(400).json({ message: error });

  const doc = {
    ...data,
    status: "pending",
    owner: {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      image: req.user.image,
    },
    createdAt: new Date(),
  };
  const equipment = await col("equipment");
  const result = await equipment.insertOne(doc);
  res.status(201).json({ insertedId: result.insertedId });
});

// ---------- ADMIN ----------

// GET /equipment/admin/all
router.get("/admin/all", verifyToken, verifyAdmin, async (req, res) => {
  const equipment = await col("equipment");
  const items = await equipment.find().sort({ createdAt: -1 }).toArray();
  res.json(items);
});

// PATCH /equipment/admin/:id/status   body: { status }
router.patch(
  "/admin/:id/status",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    const { status } = req.body;
    if (!isValidId(req.params.id) || !STATUSES.includes(status)) {
      return res.status(400).json({ message: "Invalid id or status" });
    }
    const equipment = await col("equipment");
    const result = await equipment.updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { status } }
    );
    res.json({ modifiedCount: result.modifiedCount });
  }
);

// ---------- PRIVATE (any logged-in user) ----------

// GET /equipment/:id
router.get("/:id", verifyToken, async (req, res) => {
  if (!isValidId(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  const equipment = await col("equipment");
  const item = await equipment.findOne({ _id: new ObjectId(req.params.id) });
  if (!item) return res.status(404).json({ message: "Equipment not found" });

  const canSee =
    item.status === "approved" ||
    req.user.role === "admin" ||
    item.owner.email === req.user.email;
  if (!canSee) return res.status(403).json({ message: "Forbidden" });

  res.json(item);
});

// PUT /equipment/:id  (owner of the item or admin)
router.put("/:id", verifyToken, async (req, res) => {
  if (!isValidId(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  const equipment = await col("equipment");
  const item = await equipment.findOne({ _id: new ObjectId(req.params.id) });
  if (!item) return res.status(404).json({ message: "Equipment not found" });

  const isOwner = req.user.role === "owner" && item.owner.email === req.user.email;
  if (!isOwner && req.user.role !== "admin") {
    return res.status(403).json({ message: "Forbidden" });
  }

  const { data, error } = buildPayload(req.body);
  if (error) return res.status(400).json({ message: error });

  const result = await equipment.updateOne(
    { _id: item._id },
    { $set: { ...data, updatedAt: new Date() } }
  );
  res.json({ modifiedCount: result.modifiedCount });
});

// DELETE /equipment/:id  (owner of the item or admin)
router.delete("/:id", verifyToken, async (req, res) => {
  if (!isValidId(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  const equipment = await col("equipment");
  const item = await equipment.findOne({ _id: new ObjectId(req.params.id) });
  if (!item) return res.status(404).json({ message: "Equipment not found" });

  const isOwner = req.user.role === "owner" && item.owner.email === req.user.email;
  if (!isOwner && req.user.role !== "admin") {
    return res.status(403).json({ message: "Forbidden" });
  }

  const result = await equipment.deleteOne({ _id: item._id });
  res.json({ deletedCount: result.deletedCount });
});

export default router;