export const TOOL_CATEGORIES = [
  "power_tools",
  "hand_tools",
  "gardening",
  "kitchen",
  "camping",
  "automotive",
  "other",
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<ToolCategory, string>> = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  gardening: "Gardening",
  kitchen: "Kitchen",
  camping: "Camping",
  automotive: "Automotive",
  other: "Other",
};

export const TOOL_CONDITIONS = ["new", "like_new", "good", "fair", "worn"] as const;
export type ToolCondition = (typeof TOOL_CONDITIONS)[number];

export const CONDITION_LABELS: Readonly<Record<ToolCondition, string>> = {
  new: "New",
  like_new: "Like new",
  good: "Good",
  fair: "Fair",
  worn: "Well used",
};

/** Abuse limits, enforced transactionally in mutations. */
export const LIMITS = {
  /** Active listings a single user may have at once. */
  maxActiveListingsPerUser: 25,
  /** Pending (undecided) borrow requests a single user may have at once. */
  maxPendingRequestsPerBorrower: 10,
  /** Pending requests one listing may accumulate (keeps removal bounded). */
  maxPendingRequestsPerTool: 50,
} as const;
