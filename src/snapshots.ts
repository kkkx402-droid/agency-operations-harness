import { source17, time } from "./synthetic.ts";

export const channelProfile = { provider: source17.provider, conversations: ["group-104", "group-204"] };
export const platformProfile = { provider: "fictional-platform", grants: [
  { businessId: "application-north", agency: "fictional-north" },
  { businessId: "application-west", agency: "fictional-west" },
] };
export function event(side: "north" | "west", overrides = {}) {
  return {
    conversation: side === "north" ? "group-104" : "group-204", event: source17.event,
    revision: source17.revision, observedAt: time("09:00"), direction: "inbound",
    kind: "question", sender: "partner", attachments: [], ...overrides,
  };
}
export function fact(side: "north" | "west", overrides = {}) {
  return {
    agency: `fictional-${side}`, businessId: `application-${side}`, revision: 1, observedAt: time("09:00"),
    fields: { status: "received", applicationType: "practice-application" }, ...overrides,
  };
}
export function snapshot(entries: unknown[], observedAt = time("09:00")) {
  return { status: 200, observedAt, entries };
}
