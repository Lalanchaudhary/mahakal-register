import { timed, json } from "@/lib/api-timing";

import { NextRequest } from "next/server";
import connectDB, { classifyMongoError } from "@/lib/mongodb";
import { requireAppAuth } from "@/lib/app-auth";

async function handleGET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  try {
    const mongoose = await connectDB();

    return json({
      success: true,
      message: "Database connection is healthy.",
      connected: mongoose.connection.readyState === 1,
    });
  } catch (error) {
    console.error("MongoDB connection health check failed.");

    return json(
      {
        success: false,
        connected: false,
        message: classifyMongoError(error),
      },
      { status: 503 }
    );
  }
}

export const GET = timed(handleGET);
