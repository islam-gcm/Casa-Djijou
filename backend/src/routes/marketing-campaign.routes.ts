import { Router } from "express";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";
import { requireTrackihaOwner } from "../middleware/trackiha-owner.middleware.js";
import { createAdminMarketingController,createMarketingUnsubscribeController,type MarketingUnsubscribeConfig } from "../controllers/marketing-campaign.controller.js";
import type { MarketingCampaignService } from "../services/email/marketing-campaign.service.js";
import type { MarketingDispatchRepository } from "../models/email/marketing-dispatch-repository.model.js";
import {createAdminMarketingDispatchController} from "../controllers/marketing-dispatch.controller.js";

export type { MarketingUnsubscribeConfig } from "../controllers/marketing-campaign.controller.js";

/** The eventual email link must navigate to a frontend confirmation page whose
 * URL fragment contains the bearer. It must POST the token explicitly. GET
 * (including mail scanner visits) cannot unsubscribe. No cookies are needed. */
export const createMarketingUnsubscribeRouter=(service:MarketingCampaignService,config:MarketingUnsubscribeConfig)=>{
  const router=Router();
  router.use((_req,res,next)=>{res.set("Cache-Control","no-store");res.set("Referrer-Policy","no-referrer");next();});
  router.post("/unsubscribe",createMarketingUnsubscribeController(service,config));
  return router;
};

export const createAdminMarketingRouter=(service:MarketingCampaignService,authenticate:TrackihaOwnerAuthenticator,dispatch?:MarketingDispatchRepository,releaseEnabled=false)=>{
  const router=Router();
  const controller=createAdminMarketingController(service);
  router.use(requireTrackihaOwner(authenticate));
  router.get("/campaigns/preview",controller.preview);
  router.post("/campaigns/prepare",controller.prepare);
  if(dispatch){
    const send=createAdminMarketingDispatchController(dispatch,releaseEnabled);
    router.get("/campaigns/:campaignId/status",send.status);
    router.post("/campaigns/:campaignId/release",send.release);
    router.post("/campaigns/:campaignId/cancel",send.cancel);
  }
  return router;
};
