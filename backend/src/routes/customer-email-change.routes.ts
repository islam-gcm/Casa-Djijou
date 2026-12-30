import {Router} from "express";
import type {CustomerHttpConfig} from "../middleware/customer-access.middleware.js";
import {createCustomerActionGuard,requireCustomerOrigin} from "../middleware/customer-access.middleware.js";
import type {CustomerEmailChangeService} from "../services/identity/customer-email-change.service.js";
import {createCustomerEmailChangeController} from "../controllers/customer-email-change.controller.js";
/** Mount separately at /account/email-change; enabled only with the reviewed outbox resolver. */
export const createCustomerEmailChangeRouter=(config:CustomerHttpConfig,service:CustomerEmailChangeService):Router=>{const router=Router();router.use(requireCustomerOrigin(config));const guard=createCustomerActionGuard(config);const controller=createCustomerEmailChangeController(service,config);router.post("/request",guard("email_change_request",controller.request));router.post("/confirm",guard("email_change_confirm",controller.confirm));return router;};
