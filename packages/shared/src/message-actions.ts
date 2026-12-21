export const emojis = ["👍", "❤️", "🙏", "👏", "😂", "😢"] as const;
export type ReactionEmoji = (typeof emojis)[number];
export type Reaction = { emoji: ReactionEmoji; count: number; mine: boolean };
export type MessageActivity = {
  editedAt?: number | null;
  recalledAt?: number | null;
  changeSeq?: number;
  reactions?: Reaction[];
};
export const channelRoles = ["subscriber", "admin", "publisher"] as const;
export type ChannelRole = (typeof channelRoles)[number];
export type ChannelReader = {
  userId: string;
  nickname: string | null;
  uid: string;
  role: ChannelRole;
};
export type ChannelTeam = { revision: string; readers: ChannelReader[] };
export function canPublish(role?: string) {
  return role === "owner" || role === "publisher";
}
export function canModerate(role?: string) {
  return canPublish(role) || role === "admin";
}
export function writableThread(
  c: {
    kind: string;
    membership: { role: string };
    group?: { members: { userId: string; mutedUntil: number | null }[] };
    subscriberCount?: number;
  },
  self: string,
) {
  if (c.kind === "channel") return canPublish(c.membership.role) && !!c.subscriberCount;
  if (c.kind === "group")
    return (
      !!c.group &&
      c.group.members.length > 1 &&
      (c.group.members.find((m) => m.userId === self)?.mutedUntil ?? 0) <= Date.now()
    );
  return c.kind === "dm";
}

export type ChannelPreview = {
  title: string;
  subscriberCount: number;
  expiresAt: number;
  id?: string;
};
export const channelInvitePath = "/v1/chat/channels/invitation";

// Never navigate to a pasted origin. Submit only the token to the configured API.
export function channelInviteToken(input: string) {
  return (
    /^(?:https?:\/\/[^/?#\s]+\/app\/chat#channel=|#channel=)?([a-f0-9]{48})$/.exec(
      input.trim(),
    )?.[1] ?? ""
  );
}
export function channelInviteLink(token: string, origin = "https://logoshome-web.pages.dev") {
  return origin + "/app/chat#channel=" + token;
}
