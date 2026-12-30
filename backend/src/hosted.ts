import { parseConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { readHostedDeployment } from "./middleware/hosted-gateway.middleware.js";

// The initial hosting deployment is intentionally isolated from server.ts and
// its live database/provider startup. No .env.local is loaded in locked mode.
const policy=readHostedDeployment(process.env,true);
if(!policy)throw new Error("Hosted deployment mode required");
if(policy.mode==="active") {
  // Only after separately reviewed real-store cutover and activation.
  await import("./server.js");
} else {
  const {createApp}=await import("./app.js");
  const config=parseConfig(process.env),logger=createLogger({level:"info"});
  const app=createApp({nodeEnv:"production",logger,hostedDeployment:policy});
  const server=app.listen(config.port,config.host,()=>logger.info({port:config.port,mode:"locked"},"Hosted health-only API listening"));
  for(const signal of ["SIGINT","SIGTERM"] as const)process.once(signal,()=>server.close(()=>{}));
}
