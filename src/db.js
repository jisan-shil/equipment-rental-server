import { MongoClient } from "mongodb";

let client;
let db;

export async function getDb() {
  if (db) return db;
  client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  db = client.db(process.env.DB_NAME || "equipment_rental");
  return db;
}

export const col = async (name) => (await getDb()).collection(name);