import { Router } from "express";
import type { CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import { createCustomerActionGuard,requireCustomerOrigin } from "../middleware/customer-access.middleware.js";
import { getCustomerSession,loginCustomer,logoutCustomer,requestCustomerReset,resetCustomerPassword,signupCustomer,verifyCustomerEmail,getCustomerMarketingPreference,updateCustomerMarketingPreference,getCustomerProfile,patchCustomerProfile,getCustomerAddresses,postCustomerAddress,patchCustomerAddress,deleteCustomerAddress,putCustomerDefaultAddress,putCustomerPassword } from "../controllers/customer.controller.js";
import { getCustomerWishlist,setCustomerWishlistItem } from "../controllers/customer-wishlist.controller.js";

export const createCustomerRouter=(config:CustomerHttpConfig):Router=>{
  const router=Router();const guard=createCustomerActionGuard(config);
  router.use(requireCustomerOrigin(config));
  router.post("/signup",guard("signup",signupCustomer));
  router.post("/login",guard("login",loginCustomer));
  router.post("/verify-email",guard("verify",verifyCustomerEmail));
  router.post("/request-password-reset",guard("reset_request",requestCustomerReset));
  router.post("/reset-password",guard("reset_complete",resetCustomerPassword));
  router.get("/session",getCustomerSession);
  if(config.profileEnabled===true){
    router.get("/profile",getCustomerProfile);
    router.patch("/profile",guard("account_profile",patchCustomerProfile));
    router.get("/addresses",getCustomerAddresses);
    router.post("/addresses",guard("account_profile",postCustomerAddress));
    router.patch("/addresses/:addressId",guard("account_profile",patchCustomerAddress));
    router.delete("/addresses/:addressId",guard("account_profile",deleteCustomerAddress));
    router.put("/addresses/:addressId/default",guard("account_profile",putCustomerDefaultAddress));
    router.put("/password",guard("account_password",putCustomerPassword));
  }
  router.get("/marketing-preference",getCustomerMarketingPreference);
  router.put("/marketing-preference",updateCustomerMarketingPreference);
  router.get("/wishlist",getCustomerWishlist);
  router.put("/wishlist/:productId",setCustomerWishlistItem);
  router.post("/logout",logoutCustomer);
  return router;
};
