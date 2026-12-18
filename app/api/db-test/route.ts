
import { NextRequest, NextResponse } from "next/server";
import connectDB, { classifyMongoError } from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";

export async function GET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  try {
    const mongoose = await connectDB();

    return NextResponse.json({
      success: true,
      message: "Database connection is healthy.",
      connected: mongoose.connection.readyState === 1,
    });
  } catch (error) {
    console.error("MongoDB connection health check failed.");

    return NextResponse.json(
      {
        success: false,
        connected: false,
        message: classifyMongoError(error),
      },
      { status: 503 }
    );
  }
}
