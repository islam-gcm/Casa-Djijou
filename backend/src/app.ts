import express from "express";
import type { Logger } from "pino";
import { createErrorHandler, notFoundMiddleware } from "./middleware/error.middleware.js";
import { jsonBodyParser } from "./middleware/json-body.middleware.js";
import { createRequestIdMiddleware } from "./middleware/request-id.middleware.js";
import { createApiRouter } from "./routes/api.routes.js";
import type { DevelopmentCatalogResult } from "./services/development-catalog.service.js";
import type { TrackihaOwnerAuthenticator } from "./models/identity/trackiha-owner.model.js";
import type { AdminRateReader } from "./controllers/admin.controller.js";
import type { YalidineDeliveryService } from "./services/delivery/yalidine-delivery.service.js";
import type { CustomerRouteDependencies } from "./controllers/customer.controller.js";
import { createCustomerRouter } from "./routes/customer.routes.js";
import { createOrderAccessRouter } from "./routes/order-access.routes.js";
import { createCheckoutRouter,type CheckoutRouteDependencies } from "./routes/checkout.routes.js";
import type { OrderAccessService } from "./services/order-read.service.js";
import type { PersistentCatalogReader } from "./services/persistent-catalog.service.js";
import type { AdminPromotionService } from "./services/admin-promotions.service.js";
import type { AdminCatalogService } from "./services/admin-catalog.service.js";
import type { CatalogImageService } from "./services/catalog-imagekit.service.js";
import type { AdminSaleRuleService } from "./services/admin-sale-rules.service.js";

import type { AdminOrdersRepository } from "./models/admin-orders-repository.model.js";
import type { AdminOnlineStockRepository } from "./controllers/admin-orders.controller.js";
import type { OnlineParcelService } from "./services/delivery/online-parcel.service.js";

import type { AdminFinancialRepository } from "./models/admin-financial-repository.model.js";
import type { ChannelReportRepository } from "./models/channel-report-repository.model.js";
import type { AdminOrderActivityRepository } from "./models/admin-order-activity.model.js";
import type { MarketingDispatchRepository } from "./models/email/marketing-dispatch-repository.model.js";
import type { MarketingCampaignService } from "./services/email/marketing-campaign.service.js";
import {createAdminMarketingRouter,createMarketingUnsubscribeRouter} from "./routes/marketing-campaign.routes.js";
import {marketingUnsubscribePage} from "./controllers/marketing-unsubscribe-page.controller.js";
import {createAdminDashboardRouter} from "./routes/admin-dashboard.routes.js";
import type {CancellationRequestRepository} from "./models/cancellation-request-repository.model.js";
import {createCustomerCancellationRouter,createAdminCancellationRouter} from "./routes/cancellation-request.routes.js";
import type {AdminCustomersRepository} from "./models/admin-customers-repository.model.js";
import type {MarketingHistoryRepository} from "./models/email/marketing-history-repository.model.js";
import {createAdminCustomersRouter} from "./routes/admin-customers.routes.js";
import {createAdminMarketingHistoryRouter} from "./routes/admin-marketing-history.routes.js";
import type {CatalogDiscoveryService} from "./services/catalog-discovery.service.js";
import {createCatalogDiscoveryRouter} from "./routes/catalog-discovery.routes.js";
import type {CustomerEmailChangeService} from "./services/identity/customer-email-change.service.js";
import {createCustomerEmailChangeRouter} from "./routes/customer-email-change.routes.js";

import {createHostedGatewayGuard,type HostedDeployment} from "./middleware/hosted-gateway.middleware.js";
import {createClientDemoGuard} from "./middleware/client-demo.middleware.js";
import {restrictDemoOwner,type ClientDemoPolicy} from "./services/client-demo-policy.service.js";

export type AppDependencies = { hostedDeployment?:HostedDeployment; clientDemoPolicy?:ClientDemoPolicy; logger?: Logger; demoEnabled?: boolean; nodeEnv?: NodeJS.ProcessEnv["NODE_ENV"]; developmentCatalogReader?: () => Promise<DevelopmentCatalogResult>; authenticateOwner?: TrackihaOwnerAuthenticator; adminRateReader?: AdminRateReader; deliveryService?: YalidineDeliveryService; customerIdentity?: CustomerRouteDependencies; orderAccess?:OrderAccessService;checkout?:CheckoutRouteDependencies;catalogReader?:PersistentCatalogReader;adminPromotionService?:AdminPromotionService;adminCatalogService?:AdminCatalogService;adminImageService?:CatalogImageService;adminSaleRuleService?:AdminSaleRuleService;adminOrdersRepository?:AdminOrdersRepository;adminOnlineStockRepository?:AdminOnlineStockRepository;adminOnlineParcelService?:OnlineParcelService;adminFinancialRepository?:AdminFinancialRepository;adminChannelReportRepository?:ChannelReportRepository;adminOrderActivityRepository?:AdminOrderActivityRepository;marketingCampaigns?:MarketingCampaignService;marketingUnsubscribe?:MarketingCampaignService;marketingDispatch?:MarketingDispatchRepository;marketingReleaseEnabled?:boolean;cancellationRequests?:CancellationRequestRepository;adminCustomers?:AdminCustomersRepository;marketingHistory?:MarketingHistoryRepository;catalogDiscoveryService?:CatalogDiscoveryService;customerEmailChange?:CustomerEmailChangeService };

export const createApp = (dependencies: AppDependencies = {}) => {
  const app = express();
  app.locals.developmentCatalogReader = dependencies.developmentCatalogReader;
  app.locals.adminRateReader = dependencies.adminRateReader;
  app.locals.deliveryService = dependencies.deliveryService;
  app.locals.customerIdentity=dependencies.customerIdentity;
  app.locals.catalogReader=dependencies.catalogReader;
  app.locals.catalogDiscoveryService=dependencies.catalogDiscoveryService;
  app.locals.adminPromotionService=dependencies.adminPromotionService;
  app.locals.adminCatalogService=dependencies.adminCatalogService;
  app.locals.adminImageService=dependencies.adminImageService;
  app.locals.adminSaleRuleService=dependencies.adminSaleRuleService;
  app.locals.adminOrdersRepository=dependencies.adminOrdersRepository;
  app.locals.adminOnlineStockRepository=dependencies.adminOnlineStockRepository;
  app.locals.adminOnlineParcelService=dependencies.adminOnlineParcelService;
  app.locals.adminFinancialRepository=dependencies.adminFinancialRepository;
  app.locals.adminChannelReportRepository=dependencies.adminChannelReportRepository;
  const logger = dependencies.logger;
  app.disable("x-powered-by");
  app.use(createRequestIdMiddleware(logger));
  if(dependencies.hostedDeployment)app.use(createHostedGatewayGuard(dependencies.hostedDeployment));
  if(dependencies.clientDemoPolicy)app.use(createClientDemoGuard(dependencies.clientDemoPolicy));
  app.use(jsonBodyParser);
  const nodeEnv = dependencies.nodeEnv ?? process.env.NODE_ENV ?? "development";
  const demoEnabled = !dependencies.clientDemoPolicy && nodeEnv !== "production" && (dependencies.demoEnabled ?? nodeEnv === "test");
  const rawAuthenticateOwner:TrackihaOwnerAuthenticator=dependencies.authenticateOwner??(async()=>({status:"unavailable"}));
  const authenticateOwner=dependencies.clientDemoPolicy?restrictDemoOwner(rawAuthenticateOwner,dependencies.clientDemoPolicy):rawAuthenticateOwner;
  if(dependencies.customerIdentity)app.use("/api/v1/account",createCustomerRouter(dependencies.customerIdentity.config));
  if(dependencies.customerIdentity&&dependencies.customerEmailChange)app.use("/api/v1/account/email-change",createCustomerEmailChangeRouter(dependencies.customerIdentity.config,dependencies.customerEmailChange));
  if(dependencies.customerIdentity&&dependencies.orderAccess)app.use("/api/v1/account",createOrderAccessRouter(dependencies.customerIdentity.config,dependencies.orderAccess));
  if(dependencies.customerIdentity&&dependencies.cancellationRequests){
    app.use("/api/v1/account",createCustomerCancellationRouter(dependencies.cancellationRequests,dependencies.customerIdentity.config));
    app.use("/api/v1/admin/cancellation-requests",createAdminCancellationRouter(dependencies.cancellationRequests,authenticateOwner));
  }
  if(dependencies.checkout)app.use("/api/v1/checkout",createCheckoutRouter(dependencies.checkout));
  if(dependencies.marketingCampaigns&&dependencies.customerIdentity){
    app.use("/api/v1/admin/marketing",createAdminMarketingRouter(dependencies.marketingCampaigns,authenticateOwner,dependencies.marketingDispatch,dependencies.marketingReleaseEnabled===true));
  }
  // Existing campaign /preview and /:id/status paths must take precedence over the new detail path.
  if(dependencies.marketingHistory)app.use("/api/v1/admin/marketing",createAdminMarketingHistoryRouter(dependencies.marketingHistory,authenticateOwner));
  if(dependencies.adminCustomers)app.use("/api/v1/admin/customers",createAdminCustomersRouter(dependencies.adminCustomers,authenticateOwner));
  const unsubscribe=dependencies.marketingUnsubscribe??dependencies.marketingCampaigns;
  if(unsubscribe&&dependencies.customerIdentity){
    app.get("/marketing/unsubscribe",marketingUnsubscribePage);
    app.use("/api/v1/marketing",createMarketingUnsubscribeRouter(unsubscribe,dependencies.customerIdentity.config));
  }
  if(dependencies.adminOrderActivityRepository)app.use("/api/v1/admin/dashboard",createAdminDashboardRouter(dependencies.adminOrderActivityRepository,authenticateOwner));
  if(dependencies.catalogDiscoveryService)app.use("/api/v1",createCatalogDiscoveryRouter(authenticateOwner));
  app.use("/api/v1", createApiRouter(demoEnabled,authenticateOwner));
  app.use(notFoundMiddleware);
  app.use(createErrorHandler(logger));
  return app;
};

