import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  name: { type: String, required: true, maxlength: 100 },
  normalizedName: { type: String, required: true, maxlength: 100 },
  ownerAdminId: { type: String, required: true, immutable: true },
  createdBy: { type: String, required: true, immutable: true },
}, { timestamps: true });

schema.index({ ownerAdminId: 1, normalizedName: 1 }, { unique: true });
type Party = InferSchemaType<typeof schema>;
const PartyAccount: Model<Party> = mongoose.models.PartyAccount || mongoose.model("PartyAccount", schema);
export default PartyAccount;
