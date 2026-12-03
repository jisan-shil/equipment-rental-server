import { createRemoteJWKSet, jwtVerify } from "jose";
import { col } from "../db.js";

let jwks;
const getJwks = () =>
  (jwks ??= createRemoteJWKSet(new URL(process.env.AUTH_JWKS_URL)));

// 1) Verify the JWT, then load the user's current role from the database
export const verifyToken = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Unauthorized: token missing" });
    }
    const { payload } = await jwtVerify(header.slice(7), getJwks());
    const email = payload.email;
    if (!email) return res.status(401).json({ message: "Invalid token" });

    const users = await col("user");
    const dbUser = await users.findOne({ email });
    if (!dbUser) return res.status(401).json({ message: "User not found" });

       req.user = {
      id: dbUser._id.toString(),
      email: dbUser.email,
      name: dbUser.name,
      image: dbUser.image || "",
      role: dbUser.role || "customer",
    };
    next();
  } catch (err) {
    return res.status(401).json({ message: "Unauthorized: invalid token" });
  }
};

const allow = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ message: "Forbidden: access denied" });
  }
  next();
};

// 2) Role middlewares (use after verifyToken)
export const verifyRenter = allow("customer");
export const verifyOwner = allow("owner");
export const verifyAdmin = allow("admin");
export const verifyOwnerOrAdmin = allow("owner", "admin");