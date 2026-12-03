import { NextResponse } from "next/server";
import { getUserId } from "@/lib/auth";
import {
  getUser,
  listMyGrants,
  listSharedWithMe,
  listUserGroups,
  listUsers,
} from "@/lib/db";
import { jsonError } from "@/lib/http";

export async function GET() {
  try {
    const me = await getUserId();
    const users = listUsers();

    if (!me) {
      return NextResponse.json({
        user: null,
        users,
        groups: [],
        sharedWithMe: [],
        myGrants: [],
      });
    }

    return NextResponse.json({
      user: getUser(me),
      users,
      groups: listUserGroups(me),
      sharedWithMe: listSharedWithMe(me),
      myGrants: listMyGrants(me),
    });
  } catch (err) {
    return jsonError(err);
  }
}
