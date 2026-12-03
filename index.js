import "dotenv/config";
import express from "express";
import cors from "cors";
import { getDb } from "./src/db.js";
import equipmentRoutes from "./src/routes/equipment.js";
import userRoutes from "./src/routes/users.js";
import favoriteRoutes from "./src/routes/favorites.js";
import bookingRoutes from "./src/routes/bookings.js";

const app = express();
app.use("/equipment", equipmentRoutes);
app.use("/users", userRoutes);
app.use("/favorites", favoriteRoutes);
app.use("/bookings", bookingRoutes);
const allowedOrigins = (process.env.CLIENT_URL || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json());

// connect DB before every request (works on Vercel serverless too)
app.use(async (req, res, next) => {
  try {
    await getDb();
    next();
  } catch (e) {
    res.status(500).json({ message: "Database connection failed" });
  }
});

app.get("/", (req, res) => res.send("Equipment Rental API is running"));

// routes will be added in the next steps

app.use((req, res) => res.status(404).json({ message: "Route not found" }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: err.message || "Server error" });
});

const port = process.env.PORT || 5000;
if (!process.env.VERCEL) {
  app.listen(port, () => console.log(`Server running on port ${port}`));
}

export default app;