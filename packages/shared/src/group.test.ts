import { channelInviteLink, channelInviteToken } from "./message-actions";
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupPermissions, groupInviteLink, groupInviteToken, mayManageGroup } from "./group";

const owner = { userId: "a", role: "owner", mutedUntil: null };
const admin = { userId: "b", role: "admin", mutedUntil: null };
const member = { userId: "c", role: "member", mutedUntil: null };

test("the owner must hand over before leaving and only the owner appoints admins", () => {
  assert.deepEqual(groupPermissions(owner, owner), []);
  assert.deepEqual(groupPermissions(owner, admin), ["demote", "transfer"]);
  assert.deepEqual(groupPermissions(owner, member), ["mute", "remove", "promote", "transfer"]);
  for (const actor of [admin, member]) {
    assert.deepEqual(groupPermissions(actor, actor), ["leave"]);
    assert.deepEqual(groupPermissions(actor, owner), []);
    assert.deepEqual(groupPermissions(actor, { ...admin, userId: "other" }), []);
  }
});
test("moderation is restricted to regular members, and mute expires at the deadline", () => {
  const restricted = { ...member, mutedUntil: 100 };
  assert.deepEqual(groupPermissions(admin, restricted, 99), ["unmute", "remove"]);
  assert.deepEqual(groupPermissions(admin, restricted, 100), ["mute", "remove"]);
  assert.deepEqual(groupPermissions(member, { ...member, userId: "d" }), []);
  assert.deepEqual(groupPermissions(member, undefined), []);
  for (const manager of [owner, admin])
    assert.deepEqual(groupPermissions(manager, undefined), ["add"]);
});

test("group links keep credentials in the fragment and reject unexpected formats", () => {
  const token = "ab".repeat(24);
  const url = new URL(groupInviteLink(token));
  assert.equal(url.pathname, "/app/chat");
  assert.equal(url.search, "");
  for (const value of [url.href, url.hash, token, " " + url.href + " "])
    assert.equal(groupInviteToken(value), token);
  for (const value of [
    token.slice(1),
    url.href + "x",
    url.href + "&next=bad",
    "javascript:" + url.href,
    "https://test.invalid/other#join=" + token,
  ])
    assert.equal(groupInviteToken(value), "");
  for (const role of ["owner", "admin"]) assert.ok(mayManageGroup(role));
  for (const role of ["member", "subscriber", undefined]) assert.ok(!mayManageGroup(role));
});

test("channel links stay in the fragment and never accept a group URL or conversation ID", () => {
  const token = "ce".repeat(24);
  const link = new URL(channelInviteLink(token));
  assert.equal(link.pathname, "/app/chat");
  assert.equal(link.search, "");
  for (const value of [link.href, link.hash, token, " " + link.href + " "])
    assert.equal(channelInviteToken(value), token);
  for (const value of [
    groupInviteLink(token),
    link.href + "&other=x",
    link.href + "/",
    "javascript:" + link.href,
    "convo_" + "A".repeat(26),
  ])
    assert.equal(channelInviteToken(value), "");
  assert.equal(groupInviteToken(link.href), "");
});
