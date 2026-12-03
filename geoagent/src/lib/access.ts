import type { MemoryTarget } from "./agent";
import { HttpError } from "./auth";
import { getGroup, getUser, hasGrant, isGroupMember } from "./db";
import { nsGroup, nsUser } from "./memory";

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
