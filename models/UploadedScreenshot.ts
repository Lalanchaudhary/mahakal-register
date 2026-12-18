import mongoose, { Schema, type Model } from "mongoose";

export interface IUploadedScreenshot {
  fileName: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  dataBase64: string;
  createdAt: Date;
  updatedAt: Date;
}

const UploadedScreenshotSchema = new Schema<IUploadedScreenshot>(
  {
    fileName: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: { type: String, required: true, enum: ["image/jpeg", "image/png", "image/webp"] },
    sizeBytes: { type: Number, required: true, min: 1, max: 10_000_000 },
    sha256: { type: String, required: true, trim: true, lowercase: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    dataBase64: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

UploadedScreenshotSchema.index({ sha256: 1 }, { unique: true });
UploadedScreenshotSchema.index({ createdAt: -1 });

const UploadedScreenshot: Model<IUploadedScreenshot> =
  mongoose.models.UploadedScreenshot ||
  mongoose.model<IUploadedScreenshot>("UploadedScreenshot", UploadedScreenshotSchema);

export default UploadedScreenshot;
