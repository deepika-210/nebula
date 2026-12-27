import mongoose, { Schema, type Model, type Document } from "mongoose";

export interface IReviewDocument extends Document {
  id: string;
  author?: string;
  overall: number;
  accuracy: number;
  usability: number;
  comment: string;
  submittedAt: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new Schema<IReviewDocument>(
  {
    id: { type: String, required: true, unique: true, index: true },
    author: { type: String, required: false },
    overall: { type: Number, required: true, min: 1, max: 5 },
    accuracy: { type: Number, required: true, min: 1, max: 5 },
    usability: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "" },
    submittedAt: { type: String, required: true },
  },
  {
    timestamps: true,
  }
);

export const ReviewModel: Model<IReviewDocument> =
  mongoose.models.Review ||
  mongoose.model<IReviewDocument>("Review", ReviewSchema);
