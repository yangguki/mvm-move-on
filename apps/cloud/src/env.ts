export type CloudEnv = {
  DB: D1Database;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  JWT_DEVICE_SECRET?: string;
  VIDEOS_BUCKET?: R2Bucket;
  R2_PUBLIC_BASE_URL?: string;
};