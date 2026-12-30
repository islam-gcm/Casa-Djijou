import { Router } from "express";
import { createCustomerActionGuard,requireCustomerOrigin,type CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import { requireTrackihaOwner } from "../middleware/trackiha-owner.middleware.js";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";
import type { CancellationRequestRepository } from "../models/cancellation-request-repository.model.js";
import { createCustomerCancellationController,createAdminCancellationController,createAdminCancellationListController } from "../controllers/cancellation-request.controller.js";

export const createCustomerCancellationRouter=(repo:CancellationRequestRepository,config:CustomerHttpConfig)=>{
 const router=Router(),guard=createCustomerActionGuard(config);
 router.use(requireCustomerOrigin(config));
 for(const kind of ["account","guest"] as const){
   const path=kind==="account"?"/orders/:orderId/cancellation-request":"/guest/orders/:orderId/cancellation-request";
   router.get(path,createCustomerCancellationController(repo,config,kind,"read"));
   router.post(path,guard("cancellation_request",createCustomerCancellationController(repo,config,kind,"request")));
 }
 return router;
};
export const createAdminCancellationRouter=(repo:CancellationRequestRepository,authenticate:TrackihaOwnerAuthenticator)=>{
 const router=Router();router.use(requireTrackihaOwner(authenticate));
 router.get("/",createAdminCancellationListController(repo));
 router.get("/:orderId",createAdminCancellationController(repo,"read"));
 router.post("/:orderId/decline",createAdminCancellationController(repo,"decline"));
 return router;
};
