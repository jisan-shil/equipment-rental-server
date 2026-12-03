import { Router } from "express";
import { ObjectId } from "mongodb";
import { col } from "../db.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";

const router = Router();
const ROLES = ["customer", "owner", "admin"];
const SAFE = { projection: { password: 0 } };

// GET /users/me  (any logged-in user)
router.get("/me", verifyToken, async (req, res) => {
  const users = await col("user");
  const user = await users.findOne({ email: req.user.email }, SAFE);
  res.json({ ...user, role: user.role || "customer" });
});

// PUT /users/me  (update own profile)
router.put("/me", verifyToken, async (req, res) => {
  const { name, image, phone, address } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ message: "Name is required" });
  }
  const users = await col("user");
  const result = await users.updateOne(
    { email: req.user.email },
    {
      $set: {
        name: String(name).trim(),
        image: image || "",
        phone: phone || "",
        address: address || "",
        updatedAt: new Date(),
      },
    }
  );
  res.json({ modifiedCount: result.modifiedCount });
});

// GET /users  (admin) ?search=
router.get("/", verifyToken, verifyAdmin, async (req, res) => {
  const { search = "" } = req.query;
  const filter = {};
  if (search.trim()) {
    const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: rx }, { email: rx }];
  }
  const users = await col("user");
  const list = await users
    .find(filter, SAFE)
    .sort({ createdAt: -1 })
    .toArray();
  res.json(list.map((u) => ({ ...u, role: u.role || "customer" })));
});

// PATCH /users/:id/role  (admin) body: { role }
router.patch("/:id/role", verifyToken, verifyAdmin, async (req, res) => {
  const { role } = req.body;
  if (!ObjectId.isValid(req.params.id) || !ROLES.includes(role)) {
    return res.status(400).json({ message: "Invalid id or role" });
  }
  if (req.params.id === req.user.id) {
    return res.status(400).json({ message: "You cannot change your own role" });
  }
  const users = await col("user");
  const result = await users.updateOne(
    { _id: new ObjectId(req.params.id) },
    { $set: { role } }
  );
  res.json({ modifiedCount: result.modifiedCount });
});

// DELETE /users/:id  (admin)
router.delete("/:id", verifyToken, verifyAdmin, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  if (req.params.id === req.user.id) {
    return res.status(400).json({ message: "You cannot delete yourself" });
  }
  const _id = new ObjectId(req.params.id);
  const users = await col("user");
  const result = await users.deleteOne({ _id });

  // clean up BetterAuth sessions and accounts of this user
  const ids = [_id, req.params.id];
  await (await col("session")).deleteMany({ userId: { $in: ids } });
  await (await col("account")).deleteMany({ userId: { $in: ids } });

  res.json({ deletedCount: result.deletedCount });
});

export default router;