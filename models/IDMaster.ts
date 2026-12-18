
import mongoose, { Schema, Model } from "mongoose";

export interface IIDMaster {
  idName: string;
  percentage: number;
  commission: number;
  isActive: boolean;
}

const IDMasterSchema = new Schema<IIDMaster>(
  {
    idName: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },

    percentage: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },

    commission: {
      type: Number,
      default: 7,
      enum: [7],
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

IDMasterSchema.index({ idName: 1 }, { unique: true });

const IDMaster: Model<IIDMaster> =
  mongoose.models.IDMaster ||
  mongoose.model<IIDMaster>("IDMaster", IDMasterSchema);

export default IDMaster;
