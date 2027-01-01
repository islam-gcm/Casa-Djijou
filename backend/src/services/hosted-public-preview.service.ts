import {isReviewedSiteOrigin} from "../hosted-site-origin.js";
import { Pool } from "pg";
import type { AppDependencies } from "../app.js";
import type { CheckoutPlacementRepository,CheckoutPlacementTransaction } from "../models/checkout-placement.model.js";
import type { TransactionalMessageResolver } from "../models/email/email-outbox.model.js";
import { hostedClientCatalogueConfig,hostedClientCatalogueContract,restrictHostedClientOwner } from "./hosted-client-catalogue.service.js";
import { verifyHostedScope } from "./hosted-database-check.service.js";
import { createHostedClientCatalogueExecutor } from "./hosted-client-catalogue-executor.service.js";
import { createHostedPreviewDatabase } from "./hosted-public-preview-database.service.js";
import { createAdminCatalogService } from "./admin-catalog.service.js";
import { createCatalogDiscoveryService } from "./catalog-discovery.service.js";
import { createAdminPromotionService } from "./admin-promotions.service.js";
import { createAdminSaleRuleService } from "./admin-sale-rules.service.js";
import { createImageKitCatalogService } from "./catalog-imagekit.service.js";
import { createTrackihaOwnerAuthenticator } from "./identity/trackiha-owner.service.js";
import { createYalidineRateReader,readYalidineBaseRates } from "./delivery/yalidine-rate.service.js";
import { createYalidineDeliveryService } from "./delivery/yalidine-delivery.service.js";
import { createCommerceSchemaReadiness } from "./commerce-schema-readiness.service.js";
import { createFollowupRpcReadiness,createProfileFollowupReadiness,createEmailChangeFollowupReadiness,discoveryFollowupContract,ownerHistoryFollowupContract } from "./frontend-followup-readiness.service.js";
import { createCheckoutPreviewReadiness } from "./checkout-preview-readiness.service.js";
import { createCustomerIdentityService } from "./identity/customer-identity.service.js";
import { createAccountThrottle } from "./identity/customer-rate-limit.service.js";
import { createCustomerWishlistService } from "./identity/customer-wishlist.service.js";
import { createMarketingConsentService } from "./email/marketing-consent.service.js";
import { createCustomerEmailChangeRepository } from "../models/identity/customer-email-change-repository.model.js";
import { createCustomerEmailChangeService } from "./identity/customer-email-change.service.js";
import { createOrderAccessService } from "./order-read.service.js";
import { createCheckoutDeliveryRepository } from "../models/delivery/checkout-delivery-repository.model.js";
import { createCheckoutPlacementRepository } from "../models/checkout-placement-repository.model.js";
import { loadCheckoutSource } from "../models/catalog/checkout-source.model.js";
import { createAdminOrdersRepository } from "../models/admin-orders-repository.model.js";
import { createAdminOrderActivityRepository } from "../models/admin-order-activity.model.js";
import { createAdminCustomersRepository } from "../models/admin-customers-repository.model.js";
import { createMarketingHistoryRepository } from "../models/email/marketing-history-repository.model.js";
import { createMarketingCampaignService } from "./email/marketing-campaign.service.js";
import { createEmailOutboxRepository } from "../models/email/email-outbox-repository.model.js";
import { readBrevoTransactionalTemplateIds } from "./email/brevo-template-catalog.service.js";
import { readBrevoEmailChangeTemplateIds } from "./email/brevo-email-change-templates.service.js";
import { createBrevoMessageResolver } from "./email/brevo-message-resolver.service.js";
import { withEmailChangeResolver } from "./email/brevo-email-change-resolver.service.js";
import { sendBrevoTransactionalTemplate } from "./email/brevo-transactional.service.js";
import { startEmailWorker } from "./email/email-worker.service.js";

const project="https://livbacvtwuppqsqeqlni.supabase.co";

export function hostedPublicPreviewConfig(env:NodeJS.ProcessEnv){
  const origin=env.CASA_SITE_ORIGIN;
  if(env.CASA_HOSTED_MODE!=="public-preview"||!isReviewedSiteOrigin(origin)||env.PUBLIC_SITE_URL!==origin||
    env.CASA_PUBLIC_PREVIEW_EMAIL_ACCEPTED!=="true"||env.CASA_PUBLIC_PREVIEW_YALIDINE_READS_ACCEPTED!=="true")
    throw Error("Public preview requires separately accepted transactional email and read-only tariff configuration");
  if(env.TRACKIHA_SUPABASE_SERVER_KEY?.trim()||Object.entries(env).some(([name,value])=>
    /^BREVO_MARKETING_/.test(name)&&value?.trim()||/^YALIDINE_/.test(name)&&!["YALIDINE_API_ID","YALIDINE_API_TOKEN"].includes(name)&&value?.trim()))
    throw Error("Public preview does not allow privileged Trackiha, marketing, or parcel credentials");
  const catalogueEnv=Object.fromEntries(Object.entries(env).filter(([name])=>! /^(BREVO|YALIDINE)_/.test(name)));
  const catalogue=hostedClientCatalogueConfig({...catalogueEnv,CASA_HOSTED_MODE:"client-catalogue"});
  const secret=env.COMMERCE_SECRET,apiKey=env.BREVO_API_KEY,apiId=env.YALIDINE_API_ID,apiToken=env.YALIDINE_API_TOKEN;
  if(!secret||! /^(?:[A-Za-z0-9_-]{43,128})$/.test(secret)||secret===env.CASA_EDGE_PROXY_SECRET||
    !apiKey?.trim()||!apiId?.trim()||!apiToken?.trim())throw Error("Public preview requires distinct scope secret and verified provider credentials");
  const templateIds=readBrevoTransactionalTemplateIds(env);
  if(!templateIds)throw Error("Public preview requires complete reviewed transactional template IDs");
  const emailChangeTemplateIds=readBrevoEmailChangeTemplateIds(env,templateIds);
  return {...catalogue,origin,secret,apiKey,apiId,apiToken,templateIds,emailChangeTemplateIds,
    // The account outbox polls every 10s. Keep the single reviewed connection reusable between polls, rather than reconnecting on each idle interval.
    poolConfig:{...catalogue.poolConfig,application_name:"casa_djijou_public_preview",idleTimeoutMillis:30000}};
}

/** Structurally remove persistence and quote consumption even if a future
 * controller accidentally invokes normal placement. This is separate from
 * gateway deny rules, false readiness and the database's closed gates. */
export const previewOnlyCheckoutRepository=(repository:CheckoutPlacementRepository):CheckoutPlacementRepository=>{
  if(!repository.previewRequired)throw Error("Reviewed preview contract required");
  const denied=async():Promise<never>=>{throw Error("Order creation unavailable during public preview");};
  return {previewRequired:true,transaction<T>(work:(tx:CheckoutPlacementTransaction)=>Promise<T>):Promise<T>{
    return repository.transaction(tx=>work({
      lockIdempotency:(scope,key)=>tx.lockIdempotency(scope,key),
      findExisting:denied,
      loadSellableLines:(store,ids,locale)=>tx.loadSellableLines(store,ids,locale),
      loadVerifiedDeliveryQuote:(store,scope,ref,point)=>tx.loadVerifiedDeliveryQuote(store,scope,ref,point),
      loadPromotionForUpdate:(store,code)=>tx.loadPromotionForUpdate(store,code),
      insertPending:denied,
      ...(tx.authorizeActor?{authorizeActor:actor=>tx.authorizeActor!(actor)}:{}),
      ...(tx.createPreview?{createPreview:(scope,ref,hash,expires)=>tx.createPreview!(scope,ref,hash,expires)}:{}),
    }));
  }};
};

export async function startHostedPublicPreview(env:NodeJS.ProcessEnv):Promise<{dependencies:Partial<AppDependencies>;close:()=>Promise<void>}> {
  const {storeId,ownerId,key,imageConfig,poolConfig,origin,secret,apiKey,apiId,apiToken,templateIds,emailChangeTemplateIds}=hostedPublicPreviewConfig(env);
  // Same startup metadata preflight as catalogue-only client mode, including
  // checkout integration & marketing dispatch disabled. No gate changes.
  await verifyHostedScope(poolConfig,storeId,undefined,hostedClientCatalogueContract);
  const pool=new Pool(poolConfig);pool.on("error",()=>{});
  let worker:ReturnType<typeof startEmailWorker>|undefined;
  try{
    const catalogueDb=createHostedClientCatalogueExecutor(pool,storeId,ownerId);
    const db=createHostedPreviewDatabase(pool,storeId,false,ownerId);
    const publicReads=createHostedPreviewDatabase(pool,storeId,true);
    const readiness=createCommerceSchemaReadiness(db,storeId);
    await readiness.require({catalogue:true,identity:true,wishlist:true,consent:true,dashboard:true,marketingPreparation:true});
    const previewReady=createCheckoutPreviewReadiness(db,storeId);
    if(!await createFollowupRpcReadiness(db,storeId,discoveryFollowupContract.rpcs,discoveryFollowupContract.tables)()||
      !await createFollowupRpcReadiness(db,storeId,ownerHistoryFollowupContract)()||
      !await createProfileFollowupReadiness(db,storeId)()||!await createEmailChangeFollowupReadiness(db,storeId)()||!await previewReady())
      throw Error("Public preview schema is not reviewed or ready");
    const authenticateOwner=restrictHostedClientOwner(createTrackihaOwnerAuthenticator({supabaseUrl:project,apiKey:key,storeId}),storeId,ownerId);
    const image=createImageKitCatalogService(imageConfig);
    const catalogueDiscovery=createCatalogDiscoveryService(catalogueDb,storeId),publicDiscovery=createCatalogDiscoveryService(publicReads,storeId);
    const catalogDiscoveryService={...catalogueDiscovery,browse:publicDiscovery.browse,categories:publicDiscovery.categories,category:publicDiscovery.category};
    const provider=createYalidineRateReader({apiId,apiToken});
    const deliveryService=createYalidineDeliveryService(provider); // Fixed GET-only reader; no parcel client.
    const customerIdentity={service:createCustomerIdentityService(db,storeId),config:{origin,secureCookie:true,profileEnabled:true,throttle:createAccountThrottle(db,storeId,secret)},
      marketingConsent:createMarketingConsentService(db,storeId),wishlist:createCustomerWishlistService(db,storeId)};
    const customerEmailChange=createCustomerEmailChangeService(createCustomerEmailChangeRepository(db,storeId));
    const orderAccessRaw=createOrderAccessService(db,storeId);
    const orderAccess={...orderAccessRaw,requestGuestTracking:async()=>({status:"invalid_input" as const}),
      redeemGuestTracking:async()=>({status:"invalid_challenge" as const}),getGuestOrder:async()=>({status:"not_found" as const})};
    const checkout={config:customerIdentity.config,storeId,secret,identity:customerIdentity.service,orderAccess,delivery:deliveryService,
      quotes:createCheckoutDeliveryRepository(db,storeId),placement:previewOnlyCheckoutRepository(createCheckoutPlacementRepository(db,storeId,loadCheckoutSource,{reviewedPreview:true})),
      checkPreviewReady:previewReady,checkStockReady:async()=>false};
    const marketingCampaigns=createMarketingCampaignService(db,storeId);
    const dependencies:Partial<AppDependencies>={authenticateOwner,adminCatalogService:createAdminCatalogService(catalogueDb,storeId,image.verify),catalogDiscoveryService,
      adminPromotionService:createAdminPromotionService(catalogueDb,storeId),adminSaleRuleService:createAdminSaleRuleService(catalogueDb,storeId),adminImageService:image,
      deliveryService,adminRateReader:(wilaya,commune)=>readYalidineBaseRates(provider,{fromWilayaCode:16,toWilayaCode:wilaya,toCommuneCode:commune}),
      customerIdentity,customerEmailChange,orderAccess,checkout,adminCustomers:createAdminCustomersRepository(db,storeId),
      adminOrdersRepository:createAdminOrdersRepository(db,storeId),adminOrderActivityRepository:createAdminOrderActivityRepository(db,storeId),marketingCampaigns,marketingUnsubscribe:marketingCampaigns,
      marketingHistory:createMarketingHistoryRepository(db,storeId),marketingReleaseEnabled:false};
    // No operational repositories, report writer, parcel/automatic worker or
    // marketing dispatch service here. Only account email events can be claimed.
    const core=createBrevoMessageResolver({db,storeId,templateIds,publicSiteUrl:origin});
    const resolver=withEmailChangeResolver(core,{db,storeId,publicSiteUrl:origin,templateIds:emailChangeTemplateIds});
    const resolveMessage:TransactionalMessageResolver=claim=>{
      if(!["account_verify","password_reset","email_change_verify","email_change_notice"].includes(claim.kind))throw Error("Public preview cannot resolve order/guest delivery mail");
      return resolver(claim);
    };
    worker=startEmailWorker({db,storeId,repository:createEmailOutboxRepository(db,storeId,{emailChangeEnabled:true,accountOnly:true}),
      resolveMessage,send:message=>sendBrevoTransactionalTemplate({apiKey},message),onFailure:()=>{console.error("Public preview account email worker unavailable");},accountOnly:true});
    return {dependencies,close:async()=>{try{await worker?.stop();}finally{await pool.end();}}};
  }catch{await worker?.stop();await pool.end().catch(()=>{});throw Error("Public-preview database readiness or configuration unavailable");}
}
