import type { MemoryTarget } from "./agent";
import { HttpError } from "./auth";
import {
  getGroup,
  getUser,
  hasGrant,
  isGroupMember,
  listSharedWithMe,
  listUserGroups,
  listUsers,
} from "./db";
import { nsGroup, nsUser } from "./memory";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesToken(text: string, token: string): boolean {
  if (!token) return false;
  const re = new RegExp(
    `(?:^|[^a-z0-9_.-])${escapeRegExp(token)}(?=$|[^a-z0-9_.-])`,
    "i",
  );
  return re.test(text);
}

function matchesWord(text: string, phrase: string): boolean {
  if (!phrase) return false;
  const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i");
  return re.test(text);
}

export interface ResolvedParty {
  withIds: string[];
  groupIds: string[];
  partyWarnings: string[];
}

export function resolvePartyFromPrompt(me: string, text: string): ResolvedParty {
  const sharedWithMe = listSharedWithMe(me);
  const myGroups = listUserGroups(me);
  const allUsers = listUsers();

  const withIds = new Set<string>();
  const groupIds = new Set<string>();
  const partyWarnings: string[] = [];

  for (const g of myGroups) {
    if (matchesWord(text, g.name)) {
      groupIds.add(g.id);
    }
  }

  const matchedByHandle = new Set<string>();
  for (const f of sharedWithMe) {
    if (
      matchesToken(text, `@${f.username}`) ||
      matchesToken(text, f.email) ||
      (f.username.includes(".") && matchesToken(text, f.username))
    ) {
      withIds.add(f.id);
      matchedByHandle.add(f.id);
    }
  }

  const byFirstName = new Map<string, typeof sharedWithMe>();
  for (const f of sharedWithMe) {
    const key = f.name.trim().toLowerCase();
    const list = byFirstName.get(key) ?? [];
    list.push(f);
    byFirstName.set(key, list);
  }

  for (const [nameLower, friends] of byFirstName.entries()) {
    if (!matchesWord(text, nameLower)) continue;
    const anyHandleMatched = friends.some((f) => matchedByHandle.has(f.id));
    if (anyHandleMatched) continue;

    if (friends.length === 1) {
      withIds.add(friends[0].id);
    } else if (friends.length > 1) {
      const handles = friends.map((f) => `@${f.username}`).join(", ");
      partyWarnings.push(
        `Multiple contacts named ${friends[0].name} (${handles}) — mention @handle to include a specific one.`,
      );
    }
  }

  const sharedSet = new Set(sharedWithMe.map((f) => f.id));
  for (const u of allUsers) {
    if (u.id === me || sharedSet.has(u.id)) continue;
    const mentionedExplicitly =
      matchesToken(text, `@${u.username}`) ||
      matchesToken(text, u.email) ||
      (u.username.includes(".") && matchesToken(text, u.username));
    if (mentionedExplicitly) {
      partyWarnings.push(
        `Could not load preferences for @${u.username} (not shared with you).`,
      );
    }
  }

  return {
    withIds: Array.from(withIds),
    groupIds: Array.from(groupIds),
    partyWarnings,
  };
}

export function readableNamespaces(
  me: string,
  withIds: string[] = [],
  groupIds: string[] = [],
): MemoryTarget[] {
  const meUser = getUser(me);
  const targets: MemoryTarget[] = [
    {
      label: meUser ? `Me: ${meUser.name} (@${meUser.username})` : `Me (${me})`,
      ns: nsUser(me),
      sourceType: "user",
      sourceId: me,
    },
  ];

  const seenFriends = new Set<string>();
  for (const friendId of withIds) {
    if (!friendId || friendId === me || seenFriends.has(friendId)) continue;
    seenFriends.add(friendId);

    if (!hasGrant(friendId, me)) {
      throw new HttpError(
        403,
        `Access denied: ${friendId} has not shared preferences with ${me}.`,
      );
    }
    const friend = getUser(friendId);
    targets.push({
      label: friend
        ? `Friend: ${friend.name} (@${friend.username})`
        : `Friend (${friendId})`,
      ns: nsUser(friendId),
      sourceType: "user",
      sourceId: friendId,
    });
  }

  const seenGroups = new Set<string>();
  for (const groupId of groupIds) {
    if (!groupId || seenGroups.has(groupId)) continue;
    seenGroups.add(groupId);

    if (!isGroupMember(groupId, me)) {
      throw new HttpError(
        403,
        `Access denied: ${me} is not a member of group "${groupId}".`,
      );
    }
    const group = getGroup(groupId);
    targets.push({
      label: group ? `Group: ${group.name} (${group.id})` : `Group (${groupId})`,
      ns: nsGroup(groupId),
      sourceType: "group",
      sourceId: groupId,
    });
  }

  return targets;
}
