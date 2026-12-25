import { createServer } from "node:http";

const file = "live/users.ts";
const findings = [
  { file, line: 4, endLine: 5, severity: "critical", category: "security", title: "SQL injection through `id`", body: "`findUser` puts `id` straight into the query, so `1 OR 1=1` returns every user. `userById` passes it from the request without checks. Pass it as a parameter instead.", suggestion: '  return db.query("SELECT * FROM users WHERE id = $1", [id]);' },
  { file, line: 9, endLine: null, severity: "high", category: "logic", title: "First page is skipped", body: "`firstPage` calls `listUsers(1)`, which now starts at offset 20, so the first 20 users never show up.", suggestion: "  const offset = (page - 1) * 20;" },
  { file, line: 14, endLine: null, severity: "high", category: "error-handling", title: "Delete failures are lost", body: "The promise from `db.query` is neither awaited nor returned, so `deleteUser` reports success even when the delete fails. Return the promise. </details> @sonde-live-check-nobody <b>raw</b>", suggestion: null },
  { file, line: 15, endLine: null, severity: "medium", category: "logic", title: "Always returns `true`", body: "`deleteUser` returns `true` for ids that do not exist. Return whether a row was deleted.", suggestion: null },
];

createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const system = JSON.parse(body).messages.filter((m) => m.role === "system").map((m) => JSON.stringify(m.content)).join("");
  const isJudge = system.includes("adversarial code review judge");
  const verdicts = findings.map((_, index) => ({ index, score: 95 - index, reason: "Confirmed.", suggestionIsCorrect: true, duplicateOf: null }));
  const answer = isJudge ? { verdicts } : { findings: system.includes("security code review agent") ? findings : [] };
  console.log(isJudge ? "judge" : "agent", body.length, "has-key:" + body.includes(process.env.PLANTED));
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "scripted", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer) } }], usage: { prompt_tokens: 4000, completion_tokens: 300, total_tokens: 4300 } }));
}).listen(8123);
