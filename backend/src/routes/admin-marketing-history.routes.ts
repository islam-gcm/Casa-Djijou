import {Router} from "express";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import type {MarketingHistoryRepository} from "../models/email/marketing-history-repository.model.js";
import {requireTrackihaOwner} from "../middleware/trackiha-owner.middleware.js";
import {createMarketingHistoryController} from "../controllers/marketing-history.controller.js";
export const createAdminMarketingHistoryRouter=(repo:MarketingHistoryRepository,authenticate:TrackihaOwnerAuthenticator)=>{const router=Router();router.use(requireTrackihaOwner(authenticate));const c=createMarketingHistoryController(repo);router.get("/campaigns",c.list);router.get("/campaigns/:campaignId",c.detail);return router;};
