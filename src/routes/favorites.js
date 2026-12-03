import { Router } from "express";
import { ObjectId } from "mongodb";
import { col } from "../db.js";
import { verifyToken, verifyRenter } from "../middleware/auth.js";

const router = Router();

// POST /favorites  body: { equipmentId }
router.post("/", verifyToken, verifyRenter, async (req, res) => {
  const { equipmentId } = req.body;
  if (!ObjectId.isValid(equipmentId)) {
    return res.status(400).json({ message: "Invalid equipment id" });
  }
  const equipment = await col("equipment");
  const item = await equipment.findOne({ _id: new ObjectId(equipmentId) });
  if (!item) return res.status(404).json({ message: "Equipment not found" });

  const favorites = await col("favorites");
  await favorites.updateOne(
    { userEmail: req.user.email, equipmentId: item._id },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true }
  );
  res.status(201).json({ message: "Added to favorites" });
});

// GET /favorites  (list with equipment details)
router.get("/", verifyToken, verifyRenter, async (req, res) => {
  const favorites = await col("favorites");
  const list = await favorites
    .aggregate([
      { $match: { userEmail: req.user.email } },
      {
        $lookup: {
          from: "equipment",
          localField: "equipmentId",
          foreignField: "_id",
          as: "equipment",
        },
      },
      { $unwind: "$equipment" },
      { $sort: { createdAt: -1 } },
    ])
    .toArray();
  res.json(list);
});

// GET /favorites/check/:equipmentId  -> { isFavorite }
router.get("/check/:equipmentId", verifyToken, verifyRenter, async (req, res) => {
  if (!ObjectId.isValid(req.params.equipmentId)) {
    return res.json({ isFavorite: false });
  }
  const favorites = await col("favorites");
  const found = await favorites.findOne({
    userEmail: req.user.email,
    equipmentId: new ObjectId(req.params.equipmentId),
  });
  res.json({ isFavorite: !!found });
});

// DELETE /favorites/:equipmentId
router.delete("/:equipmentId", verifyToken, verifyRenter, async (req, res) => {
  if (!ObjectId.isValid(req.params.equipmentId)) {
    return res.status(400).json({ message: "Invalid equipment id" });
  }
  const favorites = await col("favorites");
  const result = await favorites.deleteOne({
    userEmail: req.user.email,
    equipmentId: new ObjectId(req.params.equipmentId),
  });
  res.json({ deletedCount: result.deletedCount });
});

export default router;