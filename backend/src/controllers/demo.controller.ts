import type { Request, Response } from "express";
import type { ApiData } from "../models/api.model.js";
import { createDemoOrder, getDemoState, resetDemoStore, updateDemoOrder, updateDemoProduct } from "../services/demo-store.service.js";

export const getDemo = async (_req: Request, res: Response): Promise<void> => {
  const body: ApiData<ReturnType<typeof getDemoState>> = { data: getDemoState(), request_id: res.locals.requestId as string | undefined };
  res.status(200).json(body);
};

export const resetDemo = async (_req: Request, res: Response): Promise<void> => {
  const body: ApiData<ReturnType<typeof resetDemoStore>> = { data: resetDemoStore(), request_id: res.locals.requestId as string | undefined };
  res.status(200).json(body);
};

export const postDemoOrder = async (req: Request, res: Response): Promise<void> => {
  const input = req.body as Record<string, unknown>;
  const lines = Array.isArray(input?.lines) ? input.lines.filter(isRecord).map((line) => ({
    product_id: typeof line.product_id === "string" ? line.product_id : "",
    quantity: typeof line.quantity === "number" ? line.quantity : Number.NaN,
  })) : [];
  const order = createDemoOrder({
    customer_name: typeof input?.customer_name === "string" ? input.customer_name : "",
    phone: typeof input?.phone === "string" ? input.phone : "",
    wilaya: typeof input?.wilaya === "string" ? input.wilaya : "",
    commune: typeof input?.commune === "string" ? input.commune : "",
    lines,
  });
  if (!order) {
    res.status(400).json({ error: { code: "INVALID_DEMO_ORDER", message: "Check customer, address, and product quantities." }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  res.status(201).json({ data: order, request_id: res.locals.requestId as string | undefined });
};

export const postDemoOrderAction = async (req: Request, res: Response): Promise<void> => {
  const action = req.params.action;
  if (!isDemoAction(action)) {
    res.status(404).json({ error: { code: "DEMO_ACTION_NOT_FOUND", message: "Demo action not found." }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  const result = updateDemoOrder(typeof req.params.orderId === "string" ? req.params.orderId : "", action);
  if (result.error) {
    const status = result.error === "ORDER_NOT_FOUND" ? 404 : result.error === "INSUFFICIENT_STOCK" ? 409 : 400;
    res.status(status).json({ error: { code: result.error, message: demoActionMessage(result.error) }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  res.status(200).json({ data: result.order, request_id: res.locals.requestId as string | undefined });
};

export const patchDemoProduct = async (req: Request, res: Response): Promise<void> => {
  const input = req.body as Record<string, unknown>;
  const update: { active?: boolean; price_dzd?: number } = {};
  if (typeof input?.active === "boolean") update.active = input.active;
  if (typeof input?.price_dzd === "number") update.price_dzd = input.price_dzd;
  if (Object.keys(update).length === 0) {
    res.status(400).json({ error: { code: "INVALID_DEMO_PRODUCT_UPDATE", message: "Provide active or a DZD price." }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  const product = updateDemoProduct(typeof req.params.productId === "string" ? req.params.productId : "", update);
  if (!product) {
    res.status(400).json({ error: { code: "DEMO_PRODUCT_UPDATE_REJECTED", message: "Check the product and price." }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  res.status(200).json({ data: product, request_id: res.locals.requestId as string | undefined });
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isDemoAction = (value: unknown): value is "confirm" | "refuse" | "prepare" | "dispatch" | "deliver" | "cancel" =>
  value === "confirm" || value === "refuse" || value === "prepare" || value === "dispatch" || value === "deliver" || value === "cancel";
const demoActionMessage = (code: string): string => code === "INSUFFICIENT_STOCK"
  ? "Sample stock cannot cover this order. No reservation was created."
  : code === "INVALID_STATUS_TRANSITION"
    ? "This demo order cannot take that action from its current status."
    : "The demo operation could not be completed.";
