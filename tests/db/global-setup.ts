import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

// Local PostgreSQL used for database tests. Override with TEST_DATABASE_ADMIN_URL.
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? "postgresql://postgres@127.0.0.1:54329/postgres";
const DB_NAME = "cb_test";

export default async function setup() {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${DB_NAME} with (force)`);
  await admin.query(`create database ${DB_NAME}`);
  await admin.end();

  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${DB_NAME}`);
  const db = new Client({ connectionString: url });
  await db.connect();
  await db.query(readFileSync(join(__dirname, "auth-stub.sql"), "utf8"));
  const dir = join(__dirname, "../../supabase/migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.query(readFileSync(join(dir, file), "utf8"));
  }
  await db.end();
  process.env.TEST_DATABASE_URL = url;
}
