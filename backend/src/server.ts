import { existsSync } from "node:fs";
import { parseConfig } from "./config.js";
import { readHostedDeployment } from "./middleware/hosted-gateway.middleware.js";
import {readClientDemoPolicy} from "./services/client-demo-policy.service.js";
import { createApp } from "./app.js";
import { createLogger } from "./logger.js";
import { readDevelopmentCatalog, type DevelopmentCatalogConfig } from "./services/development-catalog.service.js";
import { createTrackihaOwnerAuthenticator } from "./services/identity/trackiha-owner.service.js";
import { createYalidineRateReader, readYalidineBaseRates } from "./services/delivery/yalidine-rate.service.js";
import { createYalidineDeliveryService } from "./services/delivery/yalidine-delivery.service.js";
import { createCommerceDatabase } from "./services/database.service.js";
import { createCustomerIdentityService } from "./services/identity/customer-identity.service.js";
import { createAccountThrottle } from "./services/identity/customer-rate-limit.service.js";
import { createEmailOutboxRepository } from "./models/email/email-outbox-repository.model.js";
import { readBrevoTransactionalTemplateIds } from "./services/email/brevo-template-catalog.service.js";
import { createBrevoMessageResolver,parsePublicSiteOrigin } from "./services/email/brevo-message-resolver.service.js";
import { sendBrevoTransactionalTemplate } from "./services/email/brevo-transactional.service.js";
import { startEmailWorker } from "./services/email/email-worker.service.js";
import { createOrderAccessService } from "./services/order-read.service.js";
import { createCheckoutDeliveryRepository } from "./models/delivery/checkout-delivery-repository.model.js";
import { createCheckoutPlacementRepository } from "./models/checkout-placement-repository.model.js";
import { loadCheckoutSource } from "./models/catalog/checkout-source.model.js";
import { createPersistentCatalogReader } from "./services/persistent-catalog.service.js";
import { createAdminPromotionService } from "./services/admin-promotions.service.js";
import { createAdminCatalogService } from "./services/admin-catalog.service.js";
import { createImageKitCatalogService } from "./services/catalog-imagekit.service.js";
import { createMarketingConsentService } from "./services/email/marketing-consent.service.js";
import { createCustomerWishlistService } from "./services/identity/customer-wishlist.service.js";
import { createMarketingCampaignService } from "./services/email/marketing-campaign.service.js";
import { createMarketingDispatchRepository } from "./models/email/marketing-dispatch-repository.model.js";
import { createBrevoMarketingProvider,readDedicatedBrevoMarketingConfig } from "./services/email/brevo-marketing.service.js";
import { startMarketingDispatchWorker } from "./services/email/marketing-dispatch-worker.service.js";
import { createAdminOrderActivityRepository } from "./models/admin-order-activity.model.js";
import { createAdminSaleRuleService } from "./services/admin-sale-rules.service.js";

import { createAdminOrdersRepository } from "./models/admin-orders-repository.model.js";

import { createOnlineStockRepository } from "./models/online-stock-repository.model.js";
import { createOnlineParcelRepository } from "./models/delivery/online-parcel-repository.model.js";
import { createOnlineParcelService } from "./services/delivery/online-parcel.service.js";
import { createYalidineParcelClient } from "./services/delivery/yalidine-parcel.service.js";
import { createAdminFinancialRepository } from "./models/admin-financial-repository.model.js";
import { createChannelReportRepository,prelaunchChannelReportSignature } from "./models/channel-report-repository.model.js";
import { createOrderIntegrationReadiness } from "./services/order-integration-readiness.service.js";
import { createCheckoutPreviewReadiness } from "./services/checkout-preview-readiness.service.js";
import { createFollowupRpcReadiness,cancellationFollowupContract,ownerHistoryFollowupContract,discoveryFollowupContract,createProfileFollowupReadiness,createEmailChangeFollowupReadiness } from "./services/frontend-followup-readiness.service.js";
import {createCatalogDiscoveryService} from "./services/catalog-discovery.service.js";
import {createCustomerEmailChangeRepository} from "./models/identity/customer-email-change-repository.model.js";
import {createCustomerEmailChangeService} from "./services/identity/customer-email-change.service.js";
import {readBrevoEmailChangeTemplateIds} from "./services/email/brevo-email-change-templates.service.js";
import {withEmailChangeResolver} from "./services/email/brevo-email-change-resolver.service.js";
import { createCancellationRequestRepository } from "./models/cancellation-request-repository.model.js";
import {createAdminCustomersRepository} from "./models/admin-customers-repository.model.js";
import {createMarketingHistoryRepository} from "./models/email/marketing-history-repository.model.js";
import { createCommerceSchemaReadiness } from "./services/commerce-schema-readiness.service.js";

import { createAutomaticDeliveryRepository } from "./models/delivery/automatic-delivery-repository.model.js";
import { createYalidineDeliveryPoller } from "./services/delivery/yalidine-delivery-status.service.js";
import { startAutomaticDeliveryWorker } from "./services/delivery/automatic-delivery-worker.service.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const config = parseConfig(process.env);
const hostedDeployment=readHostedDeployment(process.env);
if(hostedDeployment&&hostedDeployment.mode!=="active")throw new Error("Use npm run start:hosted for a non-active deployment");
const clientDemoPolicy=readClientDemoPolicy(process.env,config);
const logger = createLogger({ level: config.nodeEnv === "development" ? "debug" : "info" });
const catalogConfig: DevelopmentCatalogConfig | undefined =
  process.env.TRACKIHA_SUPABASE_URL && process.env.TRACKIHA_SUPABASE_SERVER_KEY &&
  process.env.TRACKIHA_STORE_ID && process.env.TRACKIHA_DEVELOPMENT_BARCODES
    ? {
        supabaseUrl: process.env.TRACKIHA_SUPABASE_URL,
        serverKey: process.env.TRACKIHA_SUPABASE_SERVER_KEY,
        storeId: process.env.TRACKIHA_STORE_ID,
        allowedBarcodes: process.env.TRACKIHA_DEVELOPMENT_BARCODES.split(",").map((barcode) => barcode.trim()),
      }
    : undefined;
const ownerConfig = process.env.TRACKIHA_SUPABASE_URL && process.env.TRACKIHA_SUPABASE_SERVER_KEY && process.env.TRACKIHA_STORE_ID
  ? { supabaseUrl: process.env.TRACKIHA_SUPABASE_URL, apiKey: process.env.TRACKIHA_SUPABASE_SERVER_KEY, storeId: process.env.TRACKIHA_STORE_ID }
  : undefined;
const yalidine = !clientDemoPolicy && process.env.YALIDINE_API_ID?.trim() && process.env.YALIDINE_API_TOKEN?.trim()
  ? createYalidineRateReader({ apiId: process.env.YALIDINE_API_ID, apiToken: process.env.YALIDINE_API_TOKEN })
  : undefined;
const deliveryService=yalidine?createYalidineDeliveryService(yalidine):undefined;
const imageKitEnabled=process.env.COMMERCE_IMAGEKIT_ENABLED==="true";
const imageKitService=(()=>{
  if(!imageKitEnabled)return undefined;
  const privateKey=process.env.IMAGEKIT_PRIVATE_KEY,urlEndpoint=process.env.IMAGEKIT_URL_ENDPOINT,storeId=process.env.TRACKIHA_STORE_ID;
  if(!privateKey||!urlEndpoint||!storeId||!ownerConfig)throw new Error("ImageKit enablement requires the configured catalog owner, private key and URL endpoint");
  return createImageKitCatalogService({privateKey,urlEndpoint,storeId});
})();
// Accounts must not be opened while activation/reset mail remains unavailable.
// Explicit enablement after applying reviewed migrations and testing the sender.
const emailEnabled=process.env.COMMERCE_EMAIL_ENABLED==="true";
// Catalogue preparation needs neither a public domain nor customer email sends.
// This independent flag opens metadata only, never order processing or accounts.
const catalogEnabled=emailEnabled||process.env.COMMERCE_CATALOG_ENABLED==="true";
const dashboardEnabled=process.env.COMMERCE_DASHBOARD_ENABLED==="true";
const prelaunchReportEnabled=process.env.COMMERCE_REPORT_PRELAUNCH_ENABLED==="true";
const marketingPreparationEnabled=process.env.COMMERCE_MARKETING_PREPARATION_ENABLED==="true";
const marketingSendEnabled=process.env.COMMERCE_MARKETING_SEND_ENABLED==="true";
if(dashboardEnabled&&!catalogEnabled)throw new Error("Dashboard requires reviewed commerce catalogue configuration");
if(marketingPreparationEnabled&&(!emailEnabled||process.env.COMMERCE_MARKETING_CONSENT_ENABLED!=="true"))throw new Error("Marketing draft preparation requires verified account/consent configuration");
// Deliberate deployment-side switch; database review gates must ALSO be active.
const orderWritesEnabled=process.env.COMMERCE_ORDER_WRITES_ENABLED==="true";
const checkoutPreviewEnabled=process.env.COMMERCE_CHECKOUT_PREVIEW_ENABLED==="true";
const cancellationRequestsEnabled=process.env.COMMERCE_CANCELLATION_REQUESTS_ENABLED==="true";
const ownerHistoryEnabled=process.env.COMMERCE_OWNER_HISTORY_ENABLED==="true";
const discoveryEnabled=process.env.COMMERCE_CATALOG_DISCOVERY_ENABLED==="true";
const profileEnabled=process.env.COMMERCE_CUSTOMER_PROFILE_ENABLED==="true";
const emailChangeEnabled=process.env.COMMERCE_CUSTOMER_EMAIL_CHANGE_ENABLED==="true";
const automaticDeliveryEnabled=process.env.COMMERCE_AUTO_DELIVERY_ENABLED==="true";
if(prelaunchReportEnabled&&(!dashboardEnabled||orderWritesEnabled||automaticDeliveryEnabled))throw new Error("Prelaunch reports require the dashboard and closed order/automatic delivery switches");
if(automaticDeliveryEnabled&&!orderWritesEnabled)throw new Error("Automatic delivery requires separately reviewed order integration");
if(orderWritesEnabled&&(!emailEnabled||!deliveryService||!checkoutPreviewEnabled))throw new Error("Reviewed order integration requires commerce identity/email, checkout preview, and Yalidine delivery");
if(checkoutPreviewEnabled&&(!emailEnabled||!deliveryService))throw new Error("Checkout preview requires reviewed commerce identity/email and Yalidine delivery");
if(cancellationRequestsEnabled&&!emailEnabled)throw new Error("Cancellation requests require reviewed commerce identity");
if(ownerHistoryEnabled&&!catalogEnabled)throw new Error("Owner history requires reviewed commerce catalogue configuration");
if(discoveryEnabled&&!catalogEnabled)throw new Error("Catalogue discovery requires reviewed commerce catalogue configuration");
if(profileEnabled&&!emailEnabled)throw new Error("Customer profile requires reviewed commerce identity");
if(emailChangeEnabled&&!profileEnabled)throw new Error("Email change requires reviewed profile and customer identity");
const commerce=await (async()=>{
  if(!catalogEnabled)return undefined;
  const url=process.env.COMMERCE_DATABASE_URL,project=process.env.TRACKIHA_SUPABASE_URL,storeId=process.env.TRACKIHA_STORE_ID,
    site=process.env.PUBLIC_SITE_URL,secret=process.env.COMMERCE_SECRET,key=process.env.BREVO_API_KEY;
  if(!url||!project||!storeId||!ownerConfig)throw new Error("Commerce catalogue requires the dedicated database and configured store/owner access");
  const db=createCommerceDatabase(url,project,storeId,()=>logger.error("Commerce database connection unavailable"));
  try{
    const readiness=createCommerceSchemaReadiness(db,storeId);
    await readiness.require({catalogue:true,identity:emailEnabled,wishlist:emailEnabled&&process.env.COMMERCE_WISHLIST_ENABLED==="true",
      consent:emailEnabled&&process.env.COMMERCE_MARKETING_CONSENT_ENABLED==="true",dashboard:dashboardEnabled,
      marketingPreparation:marketingPreparationEnabled});
    if(prelaunchReportEnabled&&!await createFollowupRpcReadiness(db,storeId,[prelaunchChannelReportSignature])())throw new Error("Prelaunch read-only reporting contract is not reviewed or ready");
    if(ownerHistoryEnabled&&!await createFollowupRpcReadiness(db,storeId,ownerHistoryFollowupContract)())throw new Error("Owner history schema is not reviewed or ready");
    if(discoveryEnabled&&!await createFollowupRpcReadiness(db,storeId,discoveryFollowupContract.rpcs,discoveryFollowupContract.tables)())throw new Error("Catalogue discovery schema is not reviewed or ready");
    if(profileEnabled&&!await createProfileFollowupReadiness(db,storeId)())throw new Error("Customer profile schema is not reviewed or ready");
    if(!emailEnabled)return {db,storeId,email:undefined};
    const ids=readBrevoTransactionalTemplateIds(process.env);
    if(!site||!secret||!key||!ids)throw new Error("Customer identity/email requires the site URL, commerce secret and complete Brevo configuration");
    const origin=parsePublicSiteOrigin(site);
    if(emailChangeEnabled&&!await createEmailChangeFollowupReadiness(db,storeId)())throw new Error("Email change schema is not reviewed or ready");
    const emailChangeTemplateIds=emailChangeEnabled?readBrevoEmailChangeTemplateIds(process.env,ids):undefined;
    const emailChange=emailChangeEnabled?createCustomerEmailChangeService(createCustomerEmailChangeRepository(db,storeId)):undefined;
    const coreResolver=createBrevoMessageResolver({db,storeId,templateIds:ids,publicSiteUrl:site});
    const customerIdentity={service:createCustomerIdentityService(db,storeId),config:{origin,secureCookie:true,profileEnabled,throttle:createAccountThrottle(db,storeId,secret)},...(process.env.COMMERCE_MARKETING_CONSENT_ENABLED==="true"?{marketingConsent:createMarketingConsentService(db,storeId)}:{}),...(process.env.COMMERCE_WISHLIST_ENABLED==="true"?{wishlist:createCustomerWishlistService(db,storeId)}:{})};
    const orderAccess=createOrderAccessService(db,storeId);
    const automaticDelivery=automaticDeliveryEnabled?createAutomaticDeliveryRepository(db,storeId):undefined;
    if(automaticDelivery&&(!await automaticDelivery.ready()||!process.env.YALIDINE_API_ID||!process.env.YALIDINE_API_TOKEN))throw new Error("Automatic Yalidine delivery recognition is not reviewed or configured");
    const reviewedReady=createOrderIntegrationReadiness(db,storeId);
    const previewReady=createCheckoutPreviewReadiness(db,storeId);
    if(checkoutPreviewEnabled&&!await previewReady())throw new Error("Checkout preview schema is not reviewed or ready");
    if(cancellationRequestsEnabled&&!await createFollowupRpcReadiness(db,storeId,cancellationFollowupContract.rpcs,cancellationFollowupContract.tables,cancellationFollowupContract.helpers)())throw new Error("Cancellation request schema is not reviewed or ready");
    if(orderWritesEnabled&&!await reviewedReady())throw new Error("Order integration review gates or guards are not ready");
    const orderAdmin=orderWritesEnabled&&deliveryService&&process.env.YALIDINE_API_ID&&process.env.YALIDINE_API_TOKEN?{
      adminOnlineStockRepository:createOnlineStockRepository(db,storeId),
      adminFinancialRepository:createAdminFinancialRepository(db,storeId),
      adminChannelReportRepository:createChannelReportRepository(db,storeId),
      adminOnlineParcelService:createOnlineParcelService(createOnlineParcelRepository(db,storeId),deliveryService,createYalidineParcelClient({apiId:process.env.YALIDINE_API_ID,apiToken:process.env.YALIDINE_API_TOKEN}),()=>orderWritesEnabled),
    }:undefined;
    const checkout=deliveryService?{config:customerIdentity.config,storeId,secret,identity:customerIdentity.service,orderAccess,delivery:deliveryService,quotes:createCheckoutDeliveryRepository(db,storeId),placement:createCheckoutPlacementRepository(db,storeId,loadCheckoutSource,{reviewedPreview:true}),checkPreviewReady:async()=>checkoutPreviewEnabled&&await previewReady(),
      // Closed until both the explicit switch and every reviewed DB gate pass.
      checkStockReady:async()=>orderWritesEnabled&&await reviewedReady()}:undefined;
    // Marketing is optional and cannot prevent transactional mail from running.
    // Only the dedicated-account isolation mode agreed for Casa Djijou is used.
    const marketingDispatch=await (async()=>{
      if(!marketingSendEnabled)return undefined;
      try{
        if(!marketingPreparationEnabled||!customerIdentity.marketingConsent)throw new Error("Marketing configuration incomplete");
        if(!await readiness.dispatchReady())throw new Error("Marketing dispatch schema not ready");
        const repository=createMarketingDispatchRepository(db,storeId);
        if(!await repository.ready())throw new Error("Marketing review gate closed");
        const provider=createBrevoMarketingProvider(readDedicatedBrevoMarketingConfig(process.env,site));
        return {repository,provider};
      }catch{logger.warn("Marketing dispatch unavailable; transactional email remains independent");return undefined;}
    })();
    return {db,storeId,email:{customerIdentity,orderAccess,checkout,orderAdmin,automaticDelivery,marketingDispatch,emailChange,repository:createEmailOutboxRepository(db,storeId,{emailChangeEnabled}),resolveMessage:emailChangeTemplateIds?withEmailChangeResolver(coreResolver,{db,storeId,templateIds:emailChangeTemplateIds,publicSiteUrl:site}):coreResolver,send:(message:Parameters<typeof sendBrevoTransactionalTemplate>[1])=>sendBrevoTransactionalTemplate({apiKey:key},message)}};
  }catch{await db.close();throw new Error("Commerce database or configuration is unavailable; ensure reviewed schema and role are provisioned");}
})();
const app = createApp({
  logger, ...(hostedDeployment?{hostedDeployment}:{}), demoEnabled: config.nodeEnv === "development"&&!clientDemoPolicy, nodeEnv: config.nodeEnv, ...(clientDemoPolicy?{clientDemoPolicy}:{}),
  ...(commerce&&cancellationRequestsEnabled?{cancellationRequests:createCancellationRequestRepository(commerce.db,commerce.storeId)}:{}),
  ...(commerce&&ownerHistoryEnabled?{adminCustomers:createAdminCustomersRepository(commerce.db,commerce.storeId),marketingHistory:createMarketingHistoryRepository(commerce.db,commerce.storeId)}:{}),
  ...(commerce&&discoveryEnabled?{catalogDiscoveryService:createCatalogDiscoveryService(commerce.db,commerce.storeId)}:{}),
  ...(commerce?.email?.emailChange?{customerEmailChange:commerce.email.emailChange}:{}),
  developmentCatalogReader: () => readDevelopmentCatalog(catalogConfig),
  authenticateOwner: createTrackihaOwnerAuthenticator(ownerConfig),
  ...(imageKitService?{adminImageService:imageKitService}:{}),
  ...(yalidine&&deliveryService ? { adminRateReader: (wilaya, commune) => readYalidineBaseRates(yalidine, { fromWilayaCode: 16, toWilayaCode: wilaya, toCommuneCode: commune }), deliveryService } : {}),
  ...(commerce?{catalogReader:createPersistentCatalogReader(commerce.db,commerce.storeId),adminPromotionService:createAdminPromotionService(commerce.db,commerce.storeId),adminCatalogService:createAdminCatalogService(commerce.db,commerce.storeId,imageKitService?.verify),adminSaleRuleService:createAdminSaleRuleService(commerce.db,commerce.storeId),
    ...(dashboardEnabled?{adminOrderActivityRepository:createAdminOrderActivityRepository(commerce.db,commerce.storeId),adminChannelReportRepository:createChannelReportRepository(commerce.db,commerce.storeId,prelaunchReportEnabled?"prelaunch":"financial")}:{}),
    ...(commerce.email?{customerIdentity:commerce.email.customerIdentity,orderAccess:commerce.email.orderAccess,adminOrdersRepository:createAdminOrdersRepository(commerce.db,commerce.storeId),...(commerce.email.orderAdmin??{}),...(commerce.email.checkout?{checkout:commerce.email.checkout}:{}),...(marketingPreparationEnabled?{marketingCampaigns:createMarketingCampaignService(commerce.db,commerce.storeId)}:{}),...(commerce.email.customerIdentity.marketingConsent?{marketingUnsubscribe:createMarketingCampaignService(commerce.db,commerce.storeId)}:{}),...(marketingPreparationEnabled?{marketingDispatch:createMarketingDispatchRepository(commerce.db,commerce.storeId),marketingReleaseEnabled:Boolean(commerce.email.marketingDispatch)}:{})}:{})}:{}),
});
const emailWorker=commerce?.email?startEmailWorker({db:commerce.db,storeId:commerce.storeId,...commerce.email,onFailure:()=>logger.error("Transactional email worker unavailable")}):undefined;
const marketingWorker=commerce?.email?.marketingDispatch?startMarketingDispatchWorker({...commerce.email.marketingDispatch,enabled:true,onFailure:()=>logger.warn("Promotional email dispatch unavailable or uncertain")}):undefined;
const deliveryWorker=commerce?.email?.automaticDelivery&&automaticDeliveryEnabled&&process.env.YALIDINE_API_ID&&process.env.YALIDINE_API_TOKEN?startAutomaticDeliveryWorker({
  repository:commerce.email.automaticDelivery,carrier:createYalidineDeliveryPoller({apiId:process.env.YALIDINE_API_ID,apiToken:process.env.YALIDINE_API_TOKEN}),enabled:true,onFailure:()=>logger.error("Automatic delivery status reconciliation unavailable")
}):undefined;
const server = app.listen(config.port, config.host, () => {
  logger.info({ port: config.port, host: config.host, environment: config.nodeEnv }, "API listening");
});

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutdown requested");
  const forceExit = setTimeout(() => {
    logger.error({ signal }, "graceful shutdown timed out");
    process.exit(1);
  }, 30_000);
  forceExit.unref();
  server.close(async (error?: Error) => {
    try{await Promise.all([emailWorker?.stop(),deliveryWorker?.stop(),marketingWorker?.stop()]);await commerce?.db.close();}catch{process.exitCode=1;}
    clearTimeout(forceExit);
    if (error) {
      logger.error({ signal }, "server close failed");
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

