import Anthropic from "@anthropic-ai/sdk";
import type { AgentEvent, Learning, Session } from "./registry";

const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

/** Short PR review summary from an agent session's log. Uses Claude if configured, else a heuristic digest. */
export async function summarizePR(session: Session, events: AgentEvent[], related: Learning[]): Promise<string> {
  const log = events
    .map((e) => `[${e.kind}${e.ok === false ? " FAIL" : e.ok ? " ok" : ""}] ${e.summary}${e.files.length ? ` (${e.files.join(", ")})` : ""}${e.detail ? `\n    ${e.detail.slice(0, 300)}` : ""}`)
    .join("\n");

  if (!hasClaude()) return heuristicSummary(events, related);

  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system:
      "You review pull requests produced by coding agents. From the agent's activity log, write a review summary for a busy human: " +
      "1) one-line what changed, 2) risk callouts (migrations, failing or skipped tests, files other agents also touched), " +
      "3) a verdict: 'Ready to merge', 'Needs a look', or 'Blocked'. Max 120 words, plain markdown bullets.",
    messages: [
      {
        role: "user",
        content:
          `Ticket ${session.ticket ?? "?"} on branch ${session.branch ?? "?"} (harness: ${session.harness}).\n\n` +
          `Activity log:\n${log}\n\n` +
          (related.length ? `Lessons other agents learned on related files:\n${related.map((l) => `- ${l.title}: ${l.lesson}`).join("\n")}` : ""),
      },
    ],
  });
  if (response.stop_reason === "refusal") return heuristicSummary(events, related);
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
  return text || heuristicSummary(events, related);
}

function heuristicSummary(events: AgentEvent[], related: Learning[]) {
  const files = [...new Set(events.flatMap((e) => e.files))];
  const tests = events.filter((e) => e.kind === "test");
  const lastTest = tests.at(-1);
  const migrations = events.filter((e) => e.kind === "migration" || e.files.some((f) => /migrations?\//.test(f)));
  const errors = events.filter((e) => e.kind === "error");
  const verdict = lastTest?.ok === false ? "Blocked" : migrations.length || !lastTest ? "Needs a look" : "Ready to merge";
  return [
    `- **Changed** ${files.length} file(s): ${files.slice(0, 5).join(", ")}${files.length > 5 ? "…" : ""}`,
    migrations.length ? `- **Migration** included: ${migrations.map((m) => m.summary).join("; ")}` : null,
    `- **Tests**: ${lastTest ? (lastTest.ok ? "passing" : "failing") + ` (${lastTest.summary})` : "none run"}`,
    errors.length ? `- Hit ${errors.length} error(s) along the way` : null,
    related.length ? `- ${related.length} related lesson(s) from other agents` : null,
    `- **Verdict: ${verdict}** (heuristic summary: add \`ANTHROPIC_API_KEY\` for a Claude review)`,
  ].filter(Boolean).join("\n");
}
