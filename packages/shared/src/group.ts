export type GroupMember = { userId: string; role: string; mutedUntil: number | null };
export type GroupInfo = { pendingCount?: number; revision: string; members: GroupMember[] };
export const groupActions = [
  "add",
  "remove",
  "leave",
  "promote",
  "demote",
  "transfer",
  "mute",
  "unmute",
] as const;
export type GroupAction = (typeof groupActions)[number];
export type GroupChange = {
  action: GroupAction;
  userId: string;
  revision: string;
  hours?: 1 | 24 | 168;
};

export function groupPermissions(
  actor: GroupMember,
  target: GroupMember | undefined,
  now = Date.now(),
): GroupAction[] {
  const owner = actor.role === "owner";
  const manager = owner || actor.role === "admin";
  if (!target) return manager ? ["add"] : [];
  if (target.userId === actor.userId) return owner ? [] : ["leave"];
  if (!manager || target.role === "owner") return [];
  if (target.role === "admin") return owner ? ["demote", "transfer"] : [];
  if (target.role !== "member") return [];
  const actions: GroupAction[] = [(target.mutedUntil ?? 0) > now ? "unmute" : "mute", "remove"];
  if (owner) actions.push("promote", "transfer");
  return actions;
}

export type GroupBoard = {
  revision: string;
  notice: string;
  pin: { id: string; createdAt: number; expiresAt: number | null } | null;
  invite?: { token: string; expiresAt: number };
  requests?: { id: string; uid: string; nickname: string | null; createdAt: number }[];
};
export type GroupPreview = {
  title: string;
  expiresAt: number;
  status: "available" | "pending" | "declined" | "joined";
  conversationId?: string;
};
export type BoardEdit = { revision: string } & (
  | { action: "notice"; text: string }
  | { action: "pin"; messageId: string | null }
  | { action: "invite"; hours: 1 | 24 | 168 }
  | { action: "revoke" }
  | { action: "approve" | "decline"; requestId: string }
);
export const mayManageGroup = (role?: string) => role === "owner" || role === "admin";

// The fragment stays out of HTTP request paths, referrers and access logs.
export function groupInviteLink(token: string, origin = "https://logoshome-web.pages.dev") {
  return origin + "/app/chat#join=" + token;
}
export function groupInviteToken(input: string) {
  return (
    /^(?:https?:\/\/[^/?#\s]+\/app\/chat#join=|#join=)?([a-f0-9]{48})$/.exec(input.trim())?.[1] ??
    ""
  );
}
