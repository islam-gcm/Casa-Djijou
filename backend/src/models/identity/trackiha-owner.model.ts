/** A Trackiha principal is separate from a commerce customer/session. */
export type TrackihaOwnerPrincipal = Readonly<{
  userId: string;
  storeId: string;
  role: "owner";
}>;

export type TrackihaOwnerAuthResult =
  | { status: "authorized"; principal: TrackihaOwnerPrincipal }
  | { status: "unauthenticated" | "forbidden" | "unavailable" };

export type TrackihaOwnerAuthenticator = (accessToken: string) => Promise<TrackihaOwnerAuthResult>;
