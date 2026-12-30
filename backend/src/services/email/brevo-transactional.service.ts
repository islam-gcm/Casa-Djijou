import type { BrevoConfig, BrevoSendResult, BrevoTemplateMessage } from "../../models/email/brevo.model.js";

const endpoint = "https://api.brevo.com/v3/smtp/email";
const maxResponseBytes = 64 * 1024;
const validEmail = (value: string): boolean =>
  value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) && !/[\r\n]/.test(value);

/** An acceptance response only needs one small message ID. Never buffer an
 * arbitrary provider error/response or persist malformed IDs. */
const acceptedMessageId = async (response:Response):Promise<string|undefined> => {
  const length=response.headers.get("content-length");
  if(response.status!==201||!response.body||length!==null&&(!/^\d+$/.test(length)||Number(length)>maxResponseBytes)){
    void response.body?.cancel().catch(()=>undefined);return undefined;
  }
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxResponseBytes){void reader.cancel().catch(()=>undefined);return undefined;}chunks.push(value);}
    const body:unknown=JSON.parse(Buffer.concat(chunks,size).toString("utf8"));
    if(typeof body!=="object"||body===null||!("messageId" in body)||typeof body.messageId!=="string"||body.messageId.length>256||!body.messageId.length||/[^\x21-\x7e]/.test(body.messageId))return undefined;
    return body.messageId;
  }finally{reader.releaseLock();}
};

/** Server-only transport. A durable outbox must own retries and deduplication. */
export const sendBrevoTransactionalTemplate = async (
  config: BrevoConfig | undefined,
  message: BrevoTemplateMessage,
  fetcher: typeof fetch = fetch,
): Promise<BrevoSendResult> => {
  if (!config?.apiKey?.trim()) return { status: "unavailable", code: "NOT_CONFIGURED" };
  if (!message || typeof message.to !== "string" || !validEmail(message.to) ||
      !Number.isSafeInteger(message.templateId) || message.templateId <= 0 ||
      !message.params || typeof message.params !== "object" || Array.isArray(message.params) ||
      Object.entries(message.params).some(([key, value]) =>
        !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
        (typeof value !== "string" && (typeof value !== "number" || !Number.isSafeInteger(value))) ||
        (typeof value === "string" && (value.length > 2048 || /[\u0000-\u001f]/.test(value))))) {
    return { status: "unavailable", code: "INVALID_MESSAGE" };
  }
  try {
    const response = await fetcher(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { "api-key": config.apiKey, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ to: [{ email: message.to }], templateId: message.templateId, params: message.params }),
      signal: AbortSignal.timeout(10_000),
    });
    const messageId=await acceptedMessageId(response);
    return messageId?{status:"accepted",messageId}:{status:"unavailable",code:"PROVIDER_UNAVAILABLE"};
  } catch {
    // A lost response may follow acceptance. Do not automatically resend.
    return { status: "unavailable", code: "PROVIDER_UNAVAILABLE" };
  }
};
