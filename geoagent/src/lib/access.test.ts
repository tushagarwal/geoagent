import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const origCwd = process.cwd();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "geoagent-db-test-"));

beforeAll(() => {
  process.chdir(tmpDir);
});

afterAll(() => {
  process.chdir(origCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("identity, multi-group ACL, and disambiguated provenance", () => {
  it("resolves users by username, @username, and email", async () => {
    const { findUserByIdentifier } = await import("./db");
    expect(findUserByIdentifier("priya.p")?.id).toBe("priya_work");
    expect(findUserByIdentifier("@priya.s")?.id).toBe("priya");
    expect(findUserByIdentifier("priya.patel@demo.local")?.id).toBe("priya_work");
    expect(findUserByIdentifier("nobody@demo.local")).toBeNull();
  });

  it("enforces per-user group visibility, 403 for non-members, and @username provenance", async () => {
    const { addGroupMember, createGroup, listUserGroups } = await import("./db");
    const { readableNamespaces } = await import("./access");

    const workGroup = createGroup("tushar", "Work Lunch", ["priya_work"]);

    const priyaWorkGroups = listUserGroups("priya_work").map((g) => g.id);
    const dadGroups = listUserGroups("dad").map((g) => g.id);
    expect(priyaWorkGroups).toContain(workGroup.id);
    expect(priyaWorkGroups).not.toContain("family");
    expect(dadGroups).toContain("family");
    expect(dadGroups).not.toContain(workGroup.id);

    // Non-member (dad) gets 403 on Work Lunch
    expect(() => readableNamespaces("dad", [], [workGroup.id])).toThrow(
      /not a member/i,
    );

    // Add priya (priya.s) to Work Lunch, then check disambiguated provenance labels
    addGroupMember(workGroup.id, "priya");
    const targets = readableNamespaces("tushar", ["priya"], [workGroup.id]);
    expect(targets.map((t) => t.label)).toEqual([
      "Me: Tushar (@tushar)",
      "Friend: Priya (@priya.s)",
      `Group: Work Lunch (${workGroup.id})`,
    ]);
  });

  it("auto-detects friends and groups from natural-language prompts and warns on unshared mentions", async () => {
    const { resolvePartyFromPrompt } = await import("./access");

    const tusharResolved = resolvePartyFromPrompt(
      "tushar",
      "italian near Ferry Building with Family and @priya.s, gelato after",
    );
    expect(tusharResolved.withIds).toEqual(["priya"]);
    expect(tusharResolved.groupIds).toEqual(["family"]);
    expect(tusharResolved.partyWarnings).toEqual([]);

    const dadResolved = resolvePartyFromPrompt(
      "dad",
      "sushi near Union Square with @priya.p",
    );
    expect(dadResolved.withIds).toEqual([]);
    expect(dadResolved.partyWarnings[0]).toMatch(/not shared with you/i);
  });
});
