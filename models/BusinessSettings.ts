import mongoose, { Schema, type Model } from "mongoose";

export interface IBusinessSettings {
  key: string;
  businessName: string;
  logoDataUrl: string;
  address: string;
  contactDetails: string;
  defaultReportTitle: string;
}

const BusinessSettingsSchema = new Schema<IBusinessSettings>({
  key: { type: String, required: true, unique: true, default: "default" },
  businessName: { type: String, trim: true, maxlength: 150, default: "ID Hisab Manager" },
  logoDataUrl: { type: String, maxlength: 1_500_000, default: "" },
  address: { type: String, trim: true, maxlength: 500, default: "" },
  contactDetails: { type: String, trim: true, maxlength: 200, default: "" },
  defaultReportTitle: { type: String, trim: true, maxlength: 150, default: "Daily ID Settlement" },
}, { timestamps: true });

const BusinessSettings: Model<IBusinessSettings> = mongoose.models.BusinessSettings
  || mongoose.model<IBusinessSettings>("BusinessSettings", BusinessSettingsSchema);

export default BusinessSettings;
