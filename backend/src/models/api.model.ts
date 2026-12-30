export type ApiError = {
  error: { code: string; message: string; details: unknown[] };
  request_id: string | undefined;
};

export type ApiData<T> = { data: T; request_id: string | undefined };
