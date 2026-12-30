import { isIP } from "node:net";
import { z } from "zod";

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().optional(),
});

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
};

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment configuration (${details})`);
  }
  const nodeEnv = result.data.NODE_ENV;
  const host = result.data.HOST ?? (nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1");
  if (isIP(host) === 0) throw new Error("Invalid environment configuration (HOST: must be an IPv4 or IPv6 address)");
  if (nodeEnv !== "production" && !isLoopbackHost(host)) {
    throw new Error("Invalid environment configuration (HOST: non-production servers must bind to a loopback address)");
  }
  return { nodeEnv, port: result.data.PORT, host };
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized.startsWith("127.") || normalized === "::1";
}
