/**
 * What a business's customers can see of a chat: the team's replies reach them,
 * the team's private notes never do.
 */
import { describe, expect, it } from "vitest";

import { openDb } from "@/amicable-embedded/server/db";
import { Platform } from "@/amicable-embedded/server/platform";
import { Workspace } from "@/amicable-embedded/server/workspace";

function setup() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u1', 'o@example.com', 'Owner', 'x', 1)").run();
  const platform = new Platform(db, Date.now);
  const business = platform.createBusiness("u1", { name: "Shop", categories: ["restaurant"] });
  return { db, workspace: new Workspace(db, business.id, Date.now) };
}

describe("website chat replies", () => {
  it("shows the customer the replies that were sent, never the private notes", () => {
    const { workspace } = setup();
    const chat = workspace.startConversation("chat");
    workspace.addMessage(chat, "customer", "Do you cater?");
    workspace.addMessage(chat, "staff", "Says they're a regular, be generous.");
    workspace.addMessage(chat, "staff", "Yes, we do. How many people?", true);
    expect(workspace.chatReplies(chat).map((r) => r.content)).toEqual(["Yes, we do. How many people?"]);
  });

  it("gives nothing for a phone call, another conversation or a made-up id", () => {
    const { workspace } = setup();
    const call = workspace.startConversation("phone");
    workspace.addMessage(call, "staff", "Called back.", true);
    expect(workspace.chatReplies(call)).toEqual([]);
    expect(workspace.chatReplies("nothing")).toEqual([]);
    expect(workspace.hasChat(call)).toBe(false);
  });
});
