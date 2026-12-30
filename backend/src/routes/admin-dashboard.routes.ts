import {Router} from "express";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import type {AdminOrderActivityRepository} from "../models/admin-order-activity.model.js";
import {requireTrackihaOwner} from "../middleware/trackiha-owner.middleware.js";
import {createAdminOrderActivityController} from "../controllers/admin-order-activity.controller.js";

export const createAdminDashboardRouter=(repo:AdminOrderActivityRepository,authenticate:TrackihaOwnerAuthenticator)=>{
  const router=Router();
  router.use(requireTrackihaOwner(authenticate));
  router.get("/order-activity",createAdminOrderActivityController(repo));
  return router;
};
