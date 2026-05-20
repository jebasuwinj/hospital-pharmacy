import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb, pgGet, usePostgres, verifyPassword } from "./db.js";

const COOKIE_NAME = "hospital_dashboard_session";
const SECRET = process.env.AUTH_SECRET || "local-prototype-secret-change-before-deploy";

function sign(payload) {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function createSessionToken(user) {
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    fullName: user.full_name,
    exp: Date.now() + 1000 * 60 * 60 * 8
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function parseSessionToken(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  if (signature !== sign(payload)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export async function getCurrentUser() {
  const cookieStore = await cookies();
  const session = parseSessionToken(cookieStore.get(COOKIE_NAME)?.value);
  if (!session) return null;

  const user = usePostgres
    ? await pgGet("SELECT id, full_name, email, role FROM users WHERE id = $1", [session.id])
    : getDb().prepare("SELECT id, full_name, email, role FROM users WHERE id = ?").get(session.id);
  return user || null;
}

export async function setSessionCookie(user) {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, createSessionToken(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 8
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export async function authenticate(email, password) {
  const user = usePostgres
    ? await pgGet("SELECT * FROM users WHERE lower(email) = lower($1)", [email])
    : getDb().prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email);
  if (!user || !verifyPassword(password, user.password_hash)) return null;
  return user;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    return { error: Response.json({ error: "Authentication required" }, { status: 401 }) };
  }
  return { user };
}

export async function requireOps() {
  const { user, error } = await requireUser();
  if (error) return { error };
  if (user.role !== "ops") {
    return { error: Response.json({ error: "Ops role required" }, { status: 403 }) };
  }
  return { user };
}
