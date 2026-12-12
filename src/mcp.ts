import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { DomainError, ref } from "./model.ts";
import type { Actor, Role } from "./model.ts";
import { intakeInputs } from "./intake.ts";
import { Harness, ruleInputs } from "./harness.ts";
import { productInputs } from "./product.ts";
import { caseFilter, caseInputs, pageInput, parse } from "./service.ts";

const everyRole: Role[] = ["agency", "operations", "reconciliation", "experience", "curator", "engineering"];
const desk: Role[] = ["agency"];
const specialist: Role[] = ["reconciliation", "experience", "operations", "curator"];
type Tool = {
  roles: Role[];
  schema: z.ZodType;
  description: string;
  invoke(args: unknown): unknown;
};
const detailArgs = pageInput.extend({ caseId: ref });

function toolsFor(service: Harness, actor: Actor): Record<string, Tool> {
  const bind = (roles: Role[], schema: z.ZodType, description: string,
    method: (caller: Actor, args: unknown) => unknown): Tool =>
    ({ roles, schema, description, invoke: args => method.call(service, actor, args) });
  return {
    work_context: bind(everyRole, pageInput, "Read current work and role procedures", service.workContext),
    read_inbox: bind(everyRole, pageInput, "Read a page of current notices", service.readInbox),
    ack_notice: bind(everyRole, caseInputs.ack_notice, "Acknowledge a notice", service.ackNotice),
    list_cases: bind(["agency", "operations"], caseFilter, "List cases in the bound view", service.listCases),
    case_details: bind(["agency", "operations"], detailArgs, "Read a case and its audit history", (_caller, args) => {
      const { caseId, ...page } = parse(detailArgs, args);
      return service.caseDetails(actor, caseId, page);
    }),
    read_intake: bind(desk, intakeInputs.read_intake, "Read scoped event metadata", service.readIntake),
    decide_intake: bind(desk, intakeInputs.decide_intake, "Defer or skip a scoped intake", service.decideIntake),
    lookup_fact: bind(desk, intakeInputs.lookup_fact, "Read approved fields and their provenance", service.lookupFact),
    prepare_draft: bind(desk, intakeInputs.prepare_draft, "Prepare local fields for a case", service.prepareDraft),
    read_draft: bind(desk, intakeInputs.read_draft, "Check a draft against the current source", service.readDraft),
    open_case: bind(desk, caseInputs.open_case, "Open one intake intent", service.openCase),
    link_event: bind(desk, caseInputs.link_event, "Link additional case evidence", service.linkEvent),
    follow_case: bind(desk, caseInputs.follow_case, "Wait, resume or verify a case", service.followCase),
    close_case: bind(desk, caseInputs.close_case, "Close with outcome evidence", service.closeCase),
    delegate: bind(desk, caseInputs.delegate, "Offer a scoped specialist task", service.delegate),
    review_task: bind(desk, caseInputs.review_task, "Review a returned task", service.reviewTask),
    flag_issue: bind(desk, productInputs.flag_issue, "Record a signal from a scoped case", service.flagIssue),
    list_issues: bind(["agency", "operations", "engineering", "experience"], pageInput, "Read the role-scoped issue view", service.listIssues),
    triage_issue: bind(["operations"], productInputs.triage_issue, "Group reviewed signals", service.triageIssue),
    route_issue: bind(["operations"], productInputs.route_issue, "Release a reviewed redacted brief", service.routeIssue),
    daily_report: bind(["operations"], productInputs.daily_report, "Generate an internal local-day report", service.dailyReport),
    deliver_fix: bind(["engineering"], productInputs.deliver_fix, "Submit a build for independent review", service.deliverFix),
    verify_fix: bind(["experience"], productInputs.verify_fix, "Record independent observations from both test identities", service.verifyFix),
    propose_rule: bind(["curator"], ruleInputs.propose_rule, "Propose a versioned procedure", service.proposeRule),
    review_rule: bind(["operations"], ruleInputs.review_rule, "Approve, reject or withdraw a rule", service.reviewRule),
    claim_task: bind(specialist, caseInputs.claim_task, "Claim a task assigned to this principal", service.claimTask),
    return_task: bind(specialist, caseInputs.return_task, "Return evidence or a blocker", service.returnTask),
  };
}

export async function serveStdio(path: string, principal: string) {
  if (!existsSync(path)) throw new DomainError("database_unavailable");
  const service = new Harness(path);
  const actor = service.launch(principal);
  const tools = toolsFor(service, actor);
  const server = new Server({ name: "agency-operations-harness", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => {
    const { role } = service.profile(actor);
    return {
      tools: Object.entries(tools).filter(([, tool]) => tool.roles.includes(role)).map(([name, tool]) => ({
        name, description: tool.description,
        inputSchema: z.toJSONSchema(tool.schema, { io: "input" }) as { type: "object" },
      })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, request => {
    try {
      const { role } = service.profile(actor);
      const { name } = request.params;
      const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
      if (!tool?.roles.includes(role)) throw new DomainError("not_found");
      const args = request.params.arguments ?? {};
      parse(tool.schema, args);
      return { content: [{ type: "text", text: JSON.stringify(tool.invoke(args)) }] };
    } catch (error) {
      const code = error instanceof DomainError ? error.code : "operation_failed";
      return { isError: true, content: [{ type: "text", text: JSON.stringify({ code }) }] };
    }
  });
  const transport = new StdioServerTransport();
  server.onclose = () => service.close();
  await server.connect(transport);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , path, principal, ...extra] = process.argv;
  try {
    if (!path || !principal || extra.length) throw new DomainError("invalid_launch");
    await serveStdio(path, principal);
  } catch (error) {
    process.stderr.write(`${error instanceof DomainError ? error.code : "startup_failed"}\n`);
    process.exitCode = 1;
  }
}
