export type GroupMember = { userId: string; role: string; mutedUntil: number | null };
export type GroupInfo = { revision: string; members: GroupMember[] };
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
