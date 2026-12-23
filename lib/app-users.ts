import "server-only";
import connectDB from "./mongodb";
import { hashPassword, verifyPassword } from "./password";
import AppUser, { type AppRole, type IAppUser } from "../models/AppUser";

export const ADMIN_PASSWORD_MIN = 8;
export const ADMIN_PASSWORD_MAX = 128;

export type PublicAppUser = {
  id: string;
  name: string;
  role: AppRole;
  createdAt: string;
};

export function normalizePersonName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 40) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'-]*$/u.test(name)) return null;
  return name;
}

function publicUser(user: { _id: unknown; name: string; role: AppRole; createdAt?: Date }): PublicAppUser {
  return {
    id: String(user._id),
    name: user.name,
    role: user.role,
    createdAt: user.createdAt ? user.createdAt.toISOString() : new Date(0).toISOString(),
  };
}

function duplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000;
}

export async function ensureSuperAdmin() {
  await connectDB();
  const existing = await AppUser.findOne({ role: "superadmin" }).select("name role createdAt").lean();
  if (existing) return existing;

  const name = normalizePersonName(process.env.SUPER_ADMIN_NAME || "superadmin");
  const password = (process.env.SUPER_ADMIN_PASSWORD || process.env.APP_ACCESS_TOKEN || "").trim();
  if (!name) throw new Error("SUPER_ADMIN_NAME must be 2–40 letters or numbers.");
  if (password.length < ADMIN_PASSWORD_MIN || password.length > 1024) {
    throw new Error("Set SUPER_ADMIN_PASSWORD (at least 8 characters), or leave it empty to use APP_ACCESS_TOKEN as the first super admin password.");
  }

  try {
    return await AppUser.create({
      name,
      nameKey: name.toLocaleLowerCase(),
      passwordHash: await hashPassword(password),
      role: "superadmin",
      isActive: true,
    });
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const created = await AppUser.findOne({ role: "superadmin" }).select("name role createdAt").lean();
    if (!created) throw error;
    return created;
  }
}

export async function authenticateAppUser(name: string, password: string) {
  await ensureSuperAdmin();
  const normalized = normalizePersonName(name);
  if (!normalized || password.length < 1 || password.length > 1024) return null;
  const user = await AppUser.findOne({ nameKey: normalized.toLocaleLowerCase(), isActive: true }).select("name role +passwordHash").lean();
  if (!user) {
    await verifyPassword(password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
    return null;
  }
  const matches = await verifyPassword(password, user.passwordHash);
  if (!matches) return null;
  return user;
}

export async function listAppUsers(): Promise<PublicAppUser[]> {
  await connectDB();
  const users = await AppUser.find().select("name role createdAt").sort({ role: -1, createdAt: 1 }).lean<Array<IAppUser & { _id: unknown }>>();
  return users.map((user) => publicUser(user));
}

export async function createAdminUser(name: string, password: string): Promise<{ ok: true; user: PublicAppUser } | { ok: false; message: string; status: 400 | 409 }> {
  const normalized = normalizePersonName(name);
  if (!normalized) return { ok: false, status: 400, message: "Enter a name using 2–40 letters or numbers." };
  if (password.length < ADMIN_PASSWORD_MIN || password.length > ADMIN_PASSWORD_MAX) {
    return { ok: false, status: 400, message: `Password must be ${ADMIN_PASSWORD_MIN}–${ADMIN_PASSWORD_MAX} characters.` };
  }
  await connectDB();
  try {
    const created = await AppUser.create({
      name: normalized,
      nameKey: normalized.toLocaleLowerCase(),
      passwordHash: await hashPassword(password),
      role: "admin",
      isActive: true,
    });
    return { ok: true, user: publicUser(created) };
  } catch (error) {
    if (duplicateKey(error)) return { ok: false, status: 409, message: "An account with this name already exists." };
    throw error;
  }
}

export async function updateAdminPassword(id: string, password: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return { status: 400, message: "Invalid admin ID." };
  if (password.length < ADMIN_PASSWORD_MIN || password.length > ADMIN_PASSWORD_MAX)
    return { status: 400, message: `Password must be ${ADMIN_PASSWORD_MIN}–${ADMIN_PASSWORD_MAX} characters.` };
  await connectDB();
  const result = await AppUser.updateOne(
    { _id: id, role: "admin" },
    { $set: { passwordHash: await hashPassword(password) } },
  );
  return result.matchedCount ? null : { status: 404, message: "Admin not found." };
}

export async function deleteAdminUser(id: string, actorId: string): Promise<{ ok: true } | { ok: false; message: string; status: 400 | 404 }> {
  if (!/^[a-f0-9]{24}$/i.test(id)) return { ok: false, status: 400, message: "That admin could not be found." };
  if (id === actorId) return { ok: false, status: 400, message: "You cannot delete the account you are signed in with." };
  await connectDB();
  const user = await AppUser.findById(id);
  if (!user || user.role !== "admin") return { ok: false, status: 404, message: "That admin could not be found." };
  await user.deleteOne();
  return { ok: true };
}
