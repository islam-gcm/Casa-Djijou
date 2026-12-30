import {Router} from "express";
import type {AdminCustomersRepository} from "../models/admin-customers-repository.model.js";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import {requireTrackihaOwner} from "../middleware/trackiha-owner.middleware.js";
import {createAdminCustomersController} from "../controllers/admin-customers.controller.js";
export const createAdminCustomersRouter=(repo:AdminCustomersRepository,authenticate:TrackihaOwnerAuthenticator)=>{const router=Router();router.use(requireTrackihaOwner(authenticate));const c=createAdminCustomersController(repo);router.get("/",c.list);router.get("/:customerId/orders",c.orders);router.get("/:customerId",c.detail);return router;};
