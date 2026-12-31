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
  if(policy.mode==="database-check") {
    const {verifyHostedDatabase}=await import("./services/hosted-database-check.service.js");
    await verifyHostedDatabase(process.env);
    logger.info("Hosted Site Test database verification passed; read-only connection closed");
  }
  const pilot=policy.mode==="site-test-pilot"?await (await import("./services/hosted-site-test-pilot.service.js")).startHostedSiteTestPilot(process.env):undefined;
  const catalogue=policy.mode==="client-catalogue"?await (await import("./services/hosted-client-catalogue.service.js")).startHostedClientCatalogue(process.env):undefined;
  const preview=policy.mode==="public-preview"?await (await import("./services/hosted-public-preview.service.js")).startHostedPublicPreview(process.env):undefined;
  const app=createApp({...(preview?.dependencies??{}),nodeEnv:"production",logger,hostedDeployment:policy,...(pilot?{authenticateOwner:pilot.authenticateOwner,adminCatalogService:pilot.adminCatalogService,catalogDiscoveryService:pilot.catalogDiscoveryService}:{}),...(catalogue?{authenticateOwner:catalogue.authenticateOwner,adminCatalogService:catalogue.adminCatalogService,catalogDiscoveryService:catalogue.catalogDiscoveryService,adminPromotionService:catalogue.adminPromotionService,adminSaleRuleService:catalogue.adminSaleRuleService,adminImageService:catalogue.adminImageService}:{})});
  const server=app.listen(config.port,config.host,()=>logger.info({port:config.port,mode:policy.mode},preview?"Hosted public storefront preview listening; order placement and stock writes unavailable":catalogue?"Hosted client catalogue-only management listening; order and stock writes unavailable":pilot?"Hosted Site Test read-only catalogue pilot listening":"Hosted health-only API listening"));
  for(const signal of ["SIGINT","SIGTERM"] as const)process.once(signal,()=>server.close(()=>{void (pilot??catalogue??preview)?.close().catch(()=>{process.exitCode=1;});}));
}
