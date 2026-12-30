export type BrevoTemplateMessage = {
  to: string;
  templateId: number;
  params: Readonly<Record<string, string | number>>;
};

export type BrevoSendResult =
  | { status: "accepted"; messageId: string }
  | { status: "unavailable"; code: "NOT_CONFIGURED" | "INVALID_MESSAGE" | "PROVIDER_UNAVAILABLE" };

export type BrevoConfig = { apiKey: string };
