import type { MemoryTarget } from "./agent";
import { HttpError } from "./auth";
import { getUser, hasGrant, isGroupMember } from "./db";
import { nsGroup, nsUser } from "./memory";

export function readableNamespaces(
  me: string,
  withIds: string[] = [],
  groupId?: string,
): MemoryTarget[] {
  const meUser = getUser(me);
  const targets: MemoryTarget[] = [
    { label: `Me (${meUser?.name ?? me})`, ns: nsUser(me) },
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
      label: `Friend (${friend?.name ?? friendId})`,
      ns: nsUser(friendId),
    });
  }

  if (groupId) {
    if (!isGroupMember(groupId, me)) {
      throw new HttpError(
        403,
        `Access denied: ${me} is not a member of group "${groupId}".`,
      );
    }
    targets.push({
      label: `Group (${groupId})`,
      ns: nsGroup(groupId),
    });
  }

  return targets;
}
