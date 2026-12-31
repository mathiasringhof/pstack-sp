#!/usr/bin/env node

import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { cost, costs = {}, unposted = 0, usedPercent = 100, balance, ms = 50 } = JSON.parse(readFileSync(join(here, "config.json"), "utf8"));
const CREDITS_PER_TOKEN = 120 / 1_000_000;
const args = process.argv.slice(2);
const log = (entry) => appendFileSync(join(here, "log"), `${JSON.stringify(entry)}\n`);
const posted = () => {
  const paid = readFileSync(join(here, "log"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter(({ call }) => call === "end").map((entry) => entry.cost);
  return usedPercent < 100 ? 0 : paid.slice(0, Math.max(0, paid.length - unposted)).reduce((total, value) => total + value, 0);
};

if (args[0] === "--version") console.log("codex-cli 0.0.0");
if (args[0] === "plugin") log({ call: "plugin", args });
if (args[0] === "exec") {
  const home = process.env.CODEX_HOME;
  const auth = join(home, "auth.json");
  const market = join(process.env.HOME, ".local/share/team");
  log({ call: "start", args, env: process.env, auth: lstatSync(auth).isSymbolicLink() && readlinkSync(auth), market: readdirSync(market, { recursive: true }).sort(), project: readdirSync(process.cwd()) });
  const price = Object.entries(costs).find(([text]) => [args.at(-1), args[args.indexOf("--effort") + 1]].some((arg) => arg.includes(text)))?.[1] ?? cost;
  const tokens = Math.round(price / CREDITS_PER_TOKEN);
  const read = (text) => ({ type: "response_item", payload: { type: "custom_tool_call_output", output: [{ type: "input_text", text }] } });
  const usage = () => ({
    timestamp: new Date().toISOString(),
    type: "event_msg",
    payload: {
      type: "token_count",
      info: { total_token_usage: { input_tokens: tokens / 2, cached_input_tokens: tokens / 4, output_tokens: 0 } },
      rate_limits: { primary: { used_percent: usedPercent }, credits: { balance: balance === undefined ? String(1000 - posted()) : balance } },
    },
  });
  const spawned = { type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "call_1", arguments: JSON.stringify({ task_name: "x", message: "m", reasoning_effort: "high" }) } };
  const events = [usage(), read(readFileSync(join(market, "pstack/skills/unslop/SKILL.md"), "utf8")), spawned];
  const dir = join(home, "sessions/2026/01/01");
  mkdirSync(dir, { recursive: true });
  const save = () => {
    for (const name of ["rollout-1", "rollout-2"]) writeFileSync(join(dir, `${name}.jsonl`), events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  };
  save();
  log({ call: "saved" });
  await new Promise((resolve) => setTimeout(resolve, ms));
  log({ call: "end", cost: price });
  events.push(usage());
  save();
}
