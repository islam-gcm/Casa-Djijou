import type { QueryExecutor } from "../catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "../database.model.js";
import type { SupportedLocale } from "../locale.model.js";
import {materializeAddressGeography,merchantDaySql,AddressGeographyUnavailable,type VerifiedAddressGeography,type AddressGeographyIdentity} from "./customer-address-geography.model.js";

type CustomerRow = { id: string; email: string; password_hash: string; email_verified: boolean; disabled: boolean };
type CustomerPublicRow = { id: string; email: string };
export type CustomerProfileRow = { id:string; email:string; name:string|null; phone:string|null; locale:SupportedLocale };
export type SavedCustomerAddress = { id:string; nickname:string|null; recipient_name:string; phone:string; street_address:string; wilaya_id:string; commune_id:string; dataset_version_id:string; wilaya_code_snapshot:number; commune_code_snapshot:number; is_default:boolean };
export type CustomerAddressInput = Omit<SavedCustomerAddress,"id"|"is_default"|"wilaya_code_snapshot"|"commune_code_snapshot">;
export type CustomerAddressWriteInput = Omit<CustomerAddressInput,keyof AddressGeographyIdentity> & (AddressGeographyIdentity|{verifiedGeography:VerifiedAddressGeography});
type ChallengeTarget = CustomerRow & { challenge_id: string; locale: SupportedLocale };
type ChallengePurpose = "verify_email" | "reset_password";
const customerColumns = "id, email, password_hash, email_verified_at IS NOT NULL AS email_verified, disabled_at IS NOT NULL AS disabled";
const qualifiedCustomerColumns = "c.id, c.email, c.password_hash, c.email_verified_at IS NOT NULL AS email_verified, c.disabled_at IS NOT NULL AS disabled";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CUSTOMER_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Keep the account lock order uniform: account first, challenge/session rows second. */
export const createCustomerIdentityRepository = (db: TransactionalQueryExecutor, configuredStoreId: string) => {
  if (!uuid.test(configuredStoreId)) throw new Error("Invalid customer store configuration");
  const storeId = configuredStoreId.toLowerCase();

  const byEmail = async (executor: QueryExecutor, email: string, lock = false): Promise<CustomerRow | null> => {
    const { rows } = await executor.query<CustomerRow>(`SELECT ${customerColumns}
      FROM commerce.customers WHERE store_id=$1::uuid AND email=$2 ${lock ? "FOR UPDATE" : ""}`, [storeId, email]);
    return rows[0] ?? null;
  };

  const lockAccount = async (tx: QueryExecutor, accountId: string): Promise<CustomerRow | null> => {
    const { rows } = await tx.query<CustomerRow>(`SELECT ${customerColumns} FROM commerce.customers
      WHERE store_id=$1::uuid AND id=$2::uuid FOR UPDATE`, [storeId, accountId]);
    return rows[0] ?? null;
  };
  const lockActiveAccountSession=async(tx:QueryExecutor,accountId:string,sessionHash:string):Promise<CustomerRow|null>=>{
    const account=await lockAccount(tx,accountId);if(!account?.email_verified||account.disabled)return null;
    const {rows}=await tx.query<{id:string}>(`SELECT id FROM commerce.customer_sessions WHERE store_id=$1::uuid AND customer_id=$2::uuid AND token_hash=$3
      AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,[storeId,accountId,sessionHash]);
    return rows.length===1?account:null;
  };

  // This function always runs under a customer row lock. Per-account limits
  // protect the outbox; HTTP routes also need an IP/global abuse limiter.
  const enqueueChallenge = async (tx: QueryExecutor, account: Pick<CustomerRow,"id" | "email">,
    purpose: ChallengePurpose, locale: SupportedLocale, forced = false): Promise<void> => {
    if (!forced) {
      const { rows } = await tx.query<{ allowed: boolean }>(`SELECT NOT EXISTS (
        SELECT 1 FROM commerce.customer_email_challenges WHERE store_id=$1::uuid AND customer_id=$2::uuid
        AND purpose=$3 AND created_at > clock_timestamp() - interval '60 seconds'
      ) AND (SELECT count(*) FROM commerce.customer_email_challenges WHERE store_id=$1::uuid AND customer_id=$2::uuid
        AND purpose=$3 AND created_at > clock_timestamp() - interval '1 hour') < 5 AS allowed`, [storeId, account.id, purpose]);
      if (rows[0]?.allowed !== true) return;
    }
    const { rows } = await tx.query<{ id: string }>(`INSERT INTO commerce.customer_email_challenges
      (store_id,customer_id,purpose,email_snapshot,locale) VALUES($1::uuid,$2::uuid,$3,$4,$5) RETURNING id`,
    [storeId, account.id, purpose, account.email, locale]);
    const challengeId = rows[0]?.id;
    if (!challengeId) throw new Error("Could not create email challenge");
    await tx.query(`INSERT INTO commerce.email_outbox(store_id,event_kind,aggregate_id,event_version)
      VALUES($1::uuid,$2,$3::uuid,1)`, [storeId, purpose === "verify_email" ? "account_verify" : "password_reset", challengeId]);
  };

  const challengeTarget = async (executor: QueryExecutor, tokenHash: string, purpose: ChallengePurpose): Promise<ChallengeTarget | null> => {
    const { rows } = await executor.query<ChallengeTarget>(`SELECT ${qualifiedCustomerColumns}, ch.id AS challenge_id, ch.locale
      FROM commerce.customer_email_challenges ch JOIN commerce.customers c
        ON c.id=ch.customer_id AND c.store_id=ch.store_id
      WHERE ch.store_id=$1::uuid AND ch.token_hash=$2 AND ch.purpose=$3 AND ch.consumed_at IS NULL
        AND ch.delivery_state IN ('sending','accepted') AND ch.expires_at > clock_timestamp()
        AND ch.email_snapshot=c.email AND c.disabled_at IS NULL`, [storeId, tokenHash, purpose]);
    return rows[0] ?? null;
  };

  const consume = async (tx: QueryExecutor, target: ChallengeTarget, account: CustomerRow,
    tokenHash: string, purpose: ChallengePurpose): Promise<boolean> => {
    const { rows } = await tx.query<{ id: string }>(`UPDATE commerce.customer_email_challenges SET consumed_at=clock_timestamp()
      WHERE store_id=$1::uuid AND id=$2::uuid AND customer_id=$3::uuid AND email_snapshot=$4 AND token_hash=$5
        AND purpose=$6 AND consumed_at IS NULL AND delivery_state IN ('sending','accepted') AND expires_at > clock_timestamp()
      RETURNING id`, [storeId, target.challenge_id, account.id, account.email, tokenHash, purpose]);
    return rows.length === 1;
  };

  const invalidateChallenges = async (tx: QueryExecutor, accountId: string): Promise<void> => {
    await tx.query(`UPDATE commerce.customer_email_challenges SET consumed_at=clock_timestamp()
      WHERE store_id=$1::uuid AND customer_id=$2::uuid AND consumed_at IS NULL`, [storeId, accountId]);
  };

  const addressIdentity = async(tx:QueryExecutor,input:CustomerAddressWriteInput):Promise<CustomerAddressInput> =>
    "verifiedGeography" in input ? {...input,...await materializeAddressGeography(tx,storeId,input.verifiedGeography)} : input;

  return {
    async getProfile(customerId:string):Promise<CustomerProfileRow|null>{
      const {rows}=await db.query<CustomerProfileRow>(`SELECT id,email,full_name AS name,phone,locale FROM commerce.customers
        WHERE store_id=$1::uuid AND id=$2::uuid AND email_verified_at IS NOT NULL AND disabled_at IS NULL`,[storeId,customerId]);
      return rows[0]??null;
    },
    async updateProfile(customerId:string,sessionHash:string,input:{name:string|null;phone:string|null;locale:SupportedLocale}):Promise<CustomerProfileRow|null>{
      return db.transaction(async tx=>{if(!await lockActiveAccountSession(tx,customerId,sessionHash))return null;const {rows}=await tx.query<CustomerProfileRow>(`UPDATE commerce.customers SET full_name=$3,phone=$4,locale=$5,updated_at=clock_timestamp()
        WHERE store_id=$1::uuid AND id=$2::uuid RETURNING id,email,full_name AS name,phone,locale`,[storeId,customerId,input.name,input.phone,input.locale]);return rows[0]??null;});
    },
    async listAddresses(customerId:string):Promise<SavedCustomerAddress[]>{
      const {rows}=await db.query<SavedCustomerAddress>(`SELECT id,nickname,recipient_name,phone,street_address,wilaya_id,commune_id,dataset_version_id,wilaya_code_snapshot,commune_code_snapshot,is_default
        FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid ORDER BY is_default DESC,created_at,id`,[storeId,customerId]);
      return rows;
    },
    async addAddress(customerId:string,sessionHash:string,input:CustomerAddressWriteInput):Promise<SavedCustomerAddress|"invalid_geography"|null>{
      return db.transaction(async tx=>{
        const account=await lockActiveAccountSession(tx,customerId,sessionHash);if(!account) return null;
        const a=await addressIdentity(tx,input);
        const valid=await tx.query(`SELECT 1 FROM commerce.location_dataset_versions v
          JOIN commerce.wilayas w ON w.store_id=v.store_id AND w.dataset_version_id=v.id AND w.id=$2::uuid
          JOIN commerce.communes c ON c.store_id=v.store_id AND c.dataset_version_id=v.id AND c.wilaya_id=w.id AND c.id=$3::uuid
          WHERE v.store_id=$1::uuid AND v.id=$4::uuid AND v.status='verified' AND v.effective_from<=${merchantDaySql}
            AND (v.effective_until IS NULL OR v.effective_until>${merchantDaySql})
            AND w.valid_from<=${merchantDaySql} AND (w.valid_until IS NULL OR w.valid_until>${merchantDaySql})
            AND c.valid_from<=${merchantDaySql} AND (c.valid_until IS NULL OR c.valid_until>${merchantDaySql}) AND w.yalidine_code IS NOT NULL AND c.yalidine_code IS NOT NULL`,[storeId,a.wilaya_id,a.commune_id,a.dataset_version_id]);
        if(!valid.rows.length){if("verifiedGeography" in input)throw new AddressGeographyUnavailable("Address geography no longer current");return "invalid_geography";}
        const {rows}=await tx.query<SavedCustomerAddress>(`INSERT INTO commerce.customer_addresses(store_id,customer_id,nickname,recipient_name,phone,street_address,wilaya_id,commune_id,dataset_version_id,wilaya_code_snapshot,commune_code_snapshot,is_default)
          SELECT $1::uuid,$2::uuid,$3,$4,$5,$6,$7::uuid,$8::uuid,$9::uuid,w.yalidine_code,c.yalidine_code,
            NOT EXISTS(SELECT 1 FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid)
          FROM commerce.wilayas w JOIN commerce.communes c ON c.store_id=w.store_id AND c.dataset_version_id=w.dataset_version_id AND c.wilaya_id=w.id
          WHERE w.store_id=$1::uuid AND w.dataset_version_id=$9::uuid AND w.id=$7::uuid AND c.id=$8::uuid AND w.yalidine_code IS NOT NULL AND c.yalidine_code IS NOT NULL
          RETURNING id,nickname,recipient_name,phone,street_address,wilaya_id,commune_id,dataset_version_id,wilaya_code_snapshot,commune_code_snapshot,is_default`,[storeId,customerId,a.nickname,a.recipient_name,a.phone,a.street_address,a.wilaya_id,a.commune_id,a.dataset_version_id]);
        if(!rows[0])throw new Error("Customer address insert failed");return rows[0];
      });
    },
    async updateAddress(customerId:string,addressId:string,sessionHash:string,input:CustomerAddressWriteInput):Promise<SavedCustomerAddress|null>{
      return db.transaction(async tx=>{const account=await lockActiveAccountSession(tx,customerId,sessionHash);if(!account)return null;
        const own=await tx.query<AddressGeographyIdentity>(`SELECT dataset_version_id,wilaya_id,commune_id FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid FOR UPDATE`,[storeId,customerId,addressId]);
        if(own.rows.length!==1)return null;
        // Saved geography is a historical convenience snapshot, not a current quote.
        // Editing only its nickname/recipient/street after the dataset expires must
        // not require a carrier operation or rewrite those IDs/codes.
        if(!("verifiedGeography" in input)&&own.rows[0]!.dataset_version_id===input.dataset_version_id.toLowerCase()&&own.rows[0]!.wilaya_id===input.wilaya_id.toLowerCase()&&own.rows[0]!.commune_id===input.commune_id.toLowerCase()){
          const {rows}=await tx.query<SavedCustomerAddress>(`UPDATE commerce.customer_addresses SET nickname=$4,recipient_name=$5,phone=$6,street_address=$7,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid RETURNING id,nickname,recipient_name,phone,street_address,wilaya_id,commune_id,dataset_version_id,wilaya_code_snapshot,commune_code_snapshot,is_default`,[storeId,customerId,addressId,input.nickname,input.recipient_name,input.phone,input.street_address]);return rows[0]??null;
        }
        const a=await addressIdentity(tx,input);
        const valid=await tx.query(`SELECT 1 FROM commerce.location_dataset_versions v JOIN commerce.wilayas w ON w.store_id=v.store_id AND w.dataset_version_id=v.id AND w.id=$2::uuid
          JOIN commerce.communes c ON c.store_id=v.store_id AND c.dataset_version_id=v.id AND c.wilaya_id=w.id AND c.id=$3::uuid
          WHERE v.store_id=$1::uuid AND v.id=$4::uuid AND v.status='verified' AND v.effective_from<=${merchantDaySql} AND (v.effective_until IS NULL OR v.effective_until>${merchantDaySql})
          AND w.valid_from<=${merchantDaySql} AND (w.valid_until IS NULL OR w.valid_until>${merchantDaySql}) AND c.valid_from<=${merchantDaySql} AND (c.valid_until IS NULL OR c.valid_until>${merchantDaySql})
          AND w.yalidine_code IS NOT NULL AND c.yalidine_code IS NOT NULL`,[storeId,a.wilaya_id,a.commune_id,a.dataset_version_id]);
        if(!valid.rows.length){if("verifiedGeography" in input)throw new AddressGeographyUnavailable("Address geography no longer current");return null;}
        const {rows}=await tx.query<SavedCustomerAddress>(`UPDATE commerce.customer_addresses SET nickname=$4,recipient_name=$5,phone=$6,street_address=$7,wilaya_id=$8::uuid,commune_id=$9::uuid,dataset_version_id=$10::uuid,
          wilaya_code_snapshot=(SELECT w.yalidine_code FROM commerce.wilayas w WHERE w.store_id=$1::uuid AND w.dataset_version_id=$10::uuid AND w.id=$8::uuid),
          commune_code_snapshot=(SELECT c.yalidine_code FROM commerce.communes c WHERE c.store_id=$1::uuid AND c.dataset_version_id=$10::uuid AND c.id=$9::uuid),updated_at=clock_timestamp()
          WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid RETURNING id,nickname,recipient_name,phone,street_address,wilaya_id,commune_id,dataset_version_id,wilaya_code_snapshot,commune_code_snapshot,is_default`,[storeId,customerId,addressId,a.nickname,a.recipient_name,a.phone,a.street_address,a.wilaya_id,a.commune_id,a.dataset_version_id]);return rows[0]??null;});
    },
    async setDefaultAddress(customerId:string,addressId:string,sessionHash:string):Promise<boolean>{return db.transaction(async tx=>{if(!await lockActiveAccountSession(tx,customerId,sessionHash))return false;const found=await tx.query(`SELECT 1 FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid FOR UPDATE`,[storeId,customerId,addressId]);if(!found.rows.length)return false;await tx.query(`UPDATE commerce.customer_addresses SET is_default=false,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND customer_id=$2::uuid AND is_default`,[storeId,customerId]);await tx.query(`UPDATE commerce.customer_addresses SET is_default=true,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid`,[storeId,customerId,addressId]);return true;});},
    async deleteAddress(customerId:string,addressId:string,sessionHash:string):Promise<boolean>{return db.transaction(async tx=>{if(!await lockActiveAccountSession(tx,customerId,sessionHash))return false;const {rows}=await tx.query<{is_default:boolean}>(`DELETE FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid AND id=$3::uuid RETURNING is_default`,[storeId,customerId,addressId]);if(!rows.length)return false;if(rows[0]!.is_default){await tx.query(`UPDATE commerce.customer_addresses SET is_default=true,updated_at=clock_timestamp() WHERE id=(SELECT id FROM commerce.customer_addresses WHERE store_id=$1::uuid AND customer_id=$2::uuid ORDER BY created_at,id LIMIT 1)`,[storeId,customerId]);}return true;});},
    async changePassword(customerId:string,sessionHash:string,expectedHash:string,newHash:string):Promise<boolean>{return db.transaction(async tx=>{const account=await lockActiveAccountSession(tx,customerId,sessionHash);if(!account||account.password_hash!==expectedHash)return false;const {rows}=await tx.query(`UPDATE commerce.customers SET password_hash=$3,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND id=$2::uuid AND password_hash=$4 RETURNING id`,[storeId,customerId,newHash,expectedHash]);if(rows.length!==1)return false;await tx.query(`UPDATE commerce.customer_sessions SET revoked_at=clock_timestamp() WHERE store_id=$1::uuid AND customer_id=$2::uuid AND revoked_at IS NULL`,[storeId,customerId]);await invalidateChallenges(tx,customerId);return true;});},
    async getPasswordHash(customerId:string):Promise<string|null>{const {rows}=await db.query<{password_hash:string}>(`SELECT password_hash FROM commerce.customers WHERE store_id=$1::uuid AND id=$2::uuid AND email_verified_at IS NOT NULL AND disabled_at IS NULL`,[storeId,customerId]);return rows[0]?.password_hash??null;},
    /** New and already-registered addresses both return success without telling which branch ran. */
    async createOrResendSignup(email: string, passwordHash: string, locale: SupportedLocale): Promise<void> {
      await db.transaction(async (tx) => {
        await tx.query(`INSERT INTO commerce.customers(store_id,email,password_hash) VALUES($1::uuid,$2,$3)
          ON CONFLICT(store_id,email) DO NOTHING`, [storeId,email,passwordHash]);
        const account = await byEmail(tx, email, true);
        if (!account) throw new Error("Customer insert did not resolve");
        // Never replace a pending/existing customer's password via duplicate signup.
        if (!account.disabled && !account.email_verified) await enqueueChallenge(tx, account, "verify_email", locale);
      });
    },

    findByEmail: (email: string) => byEmail(db, email),
    findVerificationTarget: (tokenHash: string) => challengeTarget(db, tokenHash, "verify_email"),

    /** Recheck account status and password after slow verification, under the same lock as reset. */
    async createSession(accountId: string, expectedPasswordHash: string, tokenHash: string): Promise<{ expiresAt: string } | null> {
      return db.transaction(async (tx) => {
        const account = await lockAccount(tx, accountId);
        if (!account?.email_verified || account.disabled || account.password_hash !== expectedPasswordHash) return null;
        const { rows } = await tx.query<{ expires_at: Date | string }>(`INSERT INTO commerce.customer_sessions
          (store_id,customer_id,token_hash,expires_at) VALUES($1::uuid,$2::uuid,$3,clock_timestamp()+($4::int * interval '1 second'))
          RETURNING expires_at`, [storeId,account.id,tokenHash,CUSTOMER_SESSION_TTL_SECONDS]);
        const expires = rows[0]?.expires_at;
        if (expires === undefined) throw new Error("Customer session was not created");
        return { expiresAt: new Date(expires).toISOString() };
      });
    },

    async findActiveSession(tokenHash: string): Promise<CustomerPublicRow | null> {
      const { rows } = await db.query<CustomerPublicRow>(`SELECT c.id,c.email FROM commerce.customer_sessions s
        JOIN commerce.customers c ON s.customer_id=c.id AND s.store_id=c.store_id
        WHERE s.store_id=$1::uuid AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
          AND c.disabled_at IS NULL AND c.email_verified_at IS NOT NULL`, [storeId,tokenHash]);
      return rows[0] ?? null;
    },

    async revokeSession(tokenHash: string): Promise<void> {
      await db.query(`UPDATE commerce.customer_sessions SET revoked_at=clock_timestamp()
        WHERE store_id=$1::uuid AND token_hash=$2 AND revoked_at IS NULL`, [storeId,tokenHash]);
    },

    /** Email-token and signup-password proof prevents pre-registration account hijacking. */
    async verifyEmail(tokenHash: string, expectedPasswordHash: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const target = await challengeTarget(tx, tokenHash, "verify_email");
        if (!target) return false;
        const account = await lockAccount(tx,target.id);
        if (!account || account.disabled || account.email_verified || account.email !== target.email ||
          account.password_hash !== expectedPasswordHash) return false;
        if (!await consume(tx,target,account,tokenHash,"verify_email")) return false;
        await tx.query(`UPDATE commerce.customers SET email_verified_at=clock_timestamp(), updated_at=clock_timestamp()
          WHERE store_id=$1::uuid AND id=$2::uuid`, [storeId,account.id]);
        await invalidateChallenges(tx,account.id);
        return true;
      });
    },

    async requestPasswordReset(email: string, locale: SupportedLocale): Promise<void> {
      await db.transaction(async (tx) => {
        const account = await byEmail(tx,email,true);
        // Pending accounts may recover the password but still need activation.
        if (account && !account.disabled) await enqueueChallenge(tx,account,"reset_password",locale);
      });
    },

    async resetPassword(tokenHash: string, newPasswordHash: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const target = await challengeTarget(tx,tokenHash,"reset_password");
        if (!target) return false;
        const account = await lockAccount(tx,target.id);
        if (!account || account.disabled || account.email !== target.email) return false;
        if (!await consume(tx,target,account,tokenHash,"reset_password")) return false;
        await tx.query(`UPDATE commerce.customers SET password_hash=$3,updated_at=clock_timestamp()
          WHERE store_id=$1::uuid AND id=$2::uuid`, [storeId,account.id,newPasswordHash]);
        await tx.query(`UPDATE commerce.customer_sessions SET revoked_at=clock_timestamp()
          WHERE store_id=$1::uuid AND customer_id=$2::uuid AND revoked_at IS NULL`, [storeId,account.id]);
        await invalidateChallenges(tx,account.id);
        if (!account.email_verified) await enqueueChallenge(tx,account,"verify_email",target.locale,true);
        return true;
      });
    },
  };
};

export type PersistentCustomerIdentityRepository = ReturnType<typeof createCustomerIdentityRepository>;
