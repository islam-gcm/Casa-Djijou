import pino, { type Logger } from "pino";

const redactedPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.set-cookie",
  "headers.authorization",
  "headers.cookie",
  "headers.set-cookie",
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "email",
  "phone",
  "address",
  "req.body.password",
  "req.body.email",
  "req.body.phone",
  "req.body.address",
];

export function createLogger(options: { level?: string; silent?: boolean } = {}): Logger {
  return pino({
    level: options.silent ? "silent" : (options.level ?? "info"),
    redact: { paths: redactedPaths, censor: "[REDACTED]" },
    base: { service: "casa-djijou-api" },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
