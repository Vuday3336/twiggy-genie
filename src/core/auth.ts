import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { resolveArea } from "./geo";
import { normalizeAllergens } from "./language";
import { parseDiet, type Diet } from "./policy";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export interface User {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number | null;
}

export interface ProfileInput {
  city: string;
  area?: string;
  street?: string;
  diet: string;
  allergens: string[];
  budget?: number | null;
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomId = (prefix: string, bytes = 18) => prefix + randomBytes(bytes).toString("base64url");

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 32)).toString("hex")}`;
}
async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(":") as [string, string];
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}
const DUMMY_HASH = `${"00".repeat(16)}:${"00".repeat(32)}`;

function profileColumns(p: ProfileInput) {
  const place = resolveArea(p.city, p.area);
  const budget = p.budget == null ? null : Math.round(Number(p.budget));
  if (budget !== null && !(budget > 0 && budget <= 100_000)) {
    throw new AppError("INVALID_BUDGET", "Budget must be between ₹1 and ₹1,00,000.");
  }
  const street = (p.street ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  const address = [street, place.area, place.city].filter(Boolean).join(", ");
  return [place.city, address, place.lat, place.lng, parseDiet(p.diet), normalizeAllergens(p.allergens), budget];
}

async function insertUser(q: Queryable, email: string | null, hash: string | null, name: string, profile: ProfileInput) {
  const columns = profileColumns(profile);
  const { rows } = await q.query("INSERT INTO users (email, password_hash, name) VALUES ($1,$2,$3) RETURNING id", [email, hash, name]);
  const id = rows[0]!.id as string;
  await q.query(
    "INSERT INTO profiles (user_id, city, address, lat, lng, diet, allergens, budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [id, ...columns],
  );
  await q.query("INSERT INTO carts (user_id) VALUES ($1)", [id]);
  return id;
}

export async function signUp(input: { email: string; password: string; name: string; profile: ProfileInput }) {
  const email = input.email.trim().toLowerCase();
  const hash = await hashPassword(input.password);
  const db = await getDb();
  return db.tx(async (q) => {
    const taken = await q.query("SELECT 1 FROM users WHERE email=$1", [email]);
    if (taken.rows.length) throw new AppError("EMAIL_TAKEN", "That email already has an account. Log in instead.", 409);
    return insertUser(q, email, hash, input.name.trim().slice(0, 60), input.profile);
  });
}

export async function logIn(email: string, password: string): Promise<string> {
  const db = await getDb();
  const { rows } = await db.query("SELECT id, password_hash FROM users WHERE email=$1", [email.trim().toLowerCase()]);
  // Hash even when the user does not exist, so response time does not reveal which emails are registered.
  const ok = await passwordMatches(password, rows[0]?.password_hash ?? DUMMY_HASH);
  if (!rows[0] || !ok) throw new AppError("BAD_CREDENTIALS", "Email or password is wrong.", 401);
  return rows[0].id;
}

/** Backs POST /api/eval/token: always a fresh user, never a login to an existing one. */
/**
 * Users made without an email (demo guests and eval users) are throwaway. Once every token they held has expired
 * they can never come back, so now and then they are removed, together with everything that hangs off them.
 */
export async function purgeAbandoned() {
  const db = await getDb();
  await db.query("DELETE FROM tokens WHERE expires_at < now() - interval '1 day'");
  await db.query(
    `DELETE FROM users u WHERE u.email IS NULL AND u.created_at < now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM tokens t WHERE t.user_id = u.id AND t.expires_at > now())`,
  );
}
const sometimesPurge = () => {
  if (Math.random() < 0.02) purgeAbandoned().catch((e) => console.error("[purge]", e));
};

export async function createEvalUser(profile: ProfileInput) {
  sometimesPurge();
  const db = await getDb();
  const id = await db.tx((q) => insertUser(q, null, null, "Eval user", profile));
  return issueToken(id, "mcp", "eval token", 7);
}

export async function createDemoUser() {
  sometimesPurge();
  const db = await getDb();
  return db.tx((q) => insertUser(q, null, null, "Guest", { city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 }));
}

export async function updateProfile(userId: string, profile: ProfileInput) {
  const db = await getDb();
  await db.query("UPDATE profiles SET city=$2, address=$3, lat=$4, lng=$5, diet=$6, allergens=$7, budget=$8 WHERE user_id=$1", [
    userId,
    ...profileColumns(profile),
  ]);
}

/** The raw token is returned once and never stored. */
export async function issueToken(userId: string, kind: "web" | "mcp", label: string, days: number) {
  const db = await getDb();
  const token = randomId(kind === "mcp" ? "twg_" : "web_", 32);
  await db.query(
    "INSERT INTO tokens (token_hash, user_id, kind, label, expires_at) VALUES ($1,$2,$3,$4, now() + $5::int * interval '1 day')",
    [sha256(token), userId, kind, label, days],
  );
  return token;
}

const USER_COLUMNS = "u.id, u.email, u.name, p.city, p.address, p.lat, p.lng, p.diet, p.allergens, p.budget";

export async function userForToken(token: string, kind?: "web" | "mcp"): Promise<User | null> {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT ${USER_COLUMNS} FROM tokens t JOIN users u ON u.id = t.user_id JOIN profiles p ON p.user_id = u.id
     WHERE t.token_hash = $1 AND t.expires_at > now() AND ($2::text IS NULL OR t.kind = $2::text)`,
    [sha256(token), kind ?? null],
  );
  return (rows[0] as User) ?? null;
}

/** Pass the transaction handle when already inside one. */
export async function getUser(userId: string, q?: Queryable, lock = false): Promise<User> {
  const { rows } = await (q ?? (await getDb())).query(
    `SELECT ${USER_COLUMNS} FROM users u JOIN profiles p ON p.user_id=u.id WHERE u.id=$1 ${lock ? "FOR SHARE OF p" : ""}`,
    [userId],
  );
  if (!rows[0]) throw new AppError("NO_USER", "User not found.", 404);
  return rows[0] as User;
}

export async function revokeToken(token: string) {
  await (await getDb()).query("DELETE FROM tokens WHERE token_hash=$1", [sha256(token)]);
}

export async function listMcpTokens(userId: string) {
  const { rows } = await (await getDb()).query(
    "SELECT id, label, created_at, expires_at FROM tokens WHERE user_id=$1 AND kind='mcp' AND expires_at > now() ORDER BY created_at DESC",
    [userId],
  );
  return rows;
}

export async function revokeMcpToken(userId: string, id: string) {
  await (await getDb()).query("DELETE FROM tokens WHERE user_id=$1 AND id=$2 AND kind='mcp'", [userId, id]);
}
