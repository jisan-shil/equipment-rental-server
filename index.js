import "express-async-errors";
import "dotenv/config";
import express from "express";
import cors from "cors";
import { getDb } from "./src/db.js";
import equipmentRoutes from "./src/routes/equipment.js";
import userRoutes from "./src/routes/users.js";
import favoriteRoutes from "./src/routes/favorites.js";
import bookingRoutes from "./src/routes/bookings.js";
import analyticsRoutes from "./src/routes/analytics.js";
import { runBookingUpdate, startCron } from "./src/cron.js";

const app = express();

const allowedOrigins = (process.env.CLIENT_URL || "")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

// always allow the local client during development
if (!process.env.VERCEL) {
  allowedOrigins.push("http://localhost:3000", "http://127.0.0.1:3000");
}

const corsOptions = {
  origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

// CORS must be the first middleware
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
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

app.use("/equipment", equipmentRoutes);
app.use("/users", userRoutes);
app.use("/favorites", favoriteRoutes);
app.use("/bookings", bookingRoutes);
app.use("/analytics", analyticsRoutes);

// triggered daily by Vercel Cron (or manually with the secret)
app.get("/cron/update-bookings", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  res.json(await runBookingUpdate());
});

app.use((req, res) => res.status(404).json({ message: "Route not found" }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: err.message || "Server error" });
});

const port = process.env.PORT || 5000;
if (!process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`Server running on port ${port}`);
    startCron();
  });
}

export default app;