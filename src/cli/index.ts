import { Command } from "commander";
import { runEvalCommand } from "./eval.js";

const controller = new AbortController();
process.once("SIGINT", () => {
  controller.abort();
});

const program = new Command("sonde").description("Open-source AI code reviewer for GitHub pull requests");

program
  .command("eval")
  .description("Run the eval fixtures through the review pipeline and print precision and recall")
  .requiredOption("--provider <name>", "LLM provider (openai, anthropic, google, openai-compatible)")
  .requiredOption("--model <id>", "model identifier for the provider")
  .option("--base-url <url>", "custom API base URL (required for openai-compatible)")
  .option("--fixtures <dir>", "eval fixtures directory", "evals/fixtures")
  .action(async (options: unknown) => {
    const report = await runEvalCommand(options, process.env, controller.signal);
    process.stdout.write(`${report}\n`);
  });

try {
  await program.parseAsync();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown sonde error";
  process.stderr.write(`sonde: ${message}\n`);
  process.exitCode = 1;
}
