/** Where a project can send its news, or be read from. */
export const CONNECTION_KINDS = ["slack", "webhook", "feed", "hubspot"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

/** What a Slack channel or a webhook can be told about. */
export const CONNECTION_EVENTS = ["mentions", "conversations", "reviews", "lead_search"] as const;
export type ConnectionEvent = (typeof CONNECTION_EVENTS)[number];
export const CONNECTION_EVENT_LABELS: Record<ConnectionEvent, string> = {
  mentions: "New brand mentions",
  conversations: "New customer conversations",
  reviews: "New Google reviews",
  lead_search: "Finished lead searches",
};

/** The lists a live CSV link can carry. */
export const FEED_LISTS = ["leads", "creators"] as const;
export type FeedList = (typeof FEED_LISTS)[number];
