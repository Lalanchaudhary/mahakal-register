import { measure, monitor } from "./api-timing";

import "server-only";
import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error("Database connection is not configured on the server.");
}
if (!/^mongodb(?:\+srv)?:\/\//i.test(MONGODB_URI)) {
  throw new Error("Database connection URI must use the MongoDB protocol.");
}
if (process.env.NODE_ENV === "production" && MONGODB_URI.startsWith("mongodb://") && !/[?&](?:tls|ssl)=true(?:&|$)/i.test(MONGODB_URI)) {
  throw new Error("Production MongoDB connections must enable TLS.");
}
const mongoUri: string = MONGODB_URI;

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = global.mongooseCache ?? {
  conn: null,
  promise: null,
};

global.mongooseCache = cached;

async function connectDB() {
  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(mongoUri, {
      bufferCommands: false,
      appName: "IDHisabManager",
      maxPoolSize: 10,
      minPoolSize: 0,
      maxIdleTimeMS: 60_000,
      maxConnecting: 2,
      monitorCommands: true,
      serverSelectionTimeoutMS: 10_000,
    }).then(db => {
      monitor(db.connection.getClient());
      return db;
    });
  }

  try {
    cached.conn = await cached.promise;
  } catch (error) {
    cached.promise = null;
    throw error;
  }

  return cached.conn;
}

export function classifyMongoError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  const serverReason =
    typeof error === "object" &&
    error !== null &&
    "reason" in error &&
    typeof (error as { reason?: { type?: unknown } }).reason === "object"
      ? String((error as { reason?: { type?: unknown } }).reason?.type ?? "")
      : "";

  if (/tlsv1 alert internal error|SSL alert number 80|whitelist|ReplicaSetNoPrimary|MongooseServerSelectionError/i.test(`${raw} ${serverReason}`)) {
    return "Cannot connect to MongoDB Atlas cluster (TLS handshake rejected / ReplicaSetNoPrimary). Add your current public IP address to Atlas Network Access (IP Access List) and verify the cluster is active.";
  }
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(raw)) {
    return "MongoDB Atlas DNS SRV lookup failed. Check network/DNS connectivity and MONGODB_URI host.";
  }
  if (/Authentication failed|bad auth|auth failed/i.test(raw)) {
    return "MongoDB Atlas authentication failed. Check database username/password in MONGODB_URI.";
  }
  return "MongoDB connection failed. Verify Atlas network access and cluster status.";
}

export default function database() { return measure("connect", connectDB); }
