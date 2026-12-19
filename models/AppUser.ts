import mongoose, { Schema, type Model } from "mongoose";

export type AppRole = "superadmin" | "admin";

export interface IAppUser {
  name: string;
  nameKey: string;
  passwordHash: string;
  role: AppRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const AppUserSchema = new Schema<IAppUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    nameKey: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["superadmin", "admin"], required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

AppUserSchema.index({ nameKey: 1 }, { unique: true });
AppUserSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "superadmin" } });

const AppUser: Model<IAppUser> = mongoose.models.AppUser || mongoose.model<IAppUser>("AppUser", AppUserSchema);

export default AppUser;
