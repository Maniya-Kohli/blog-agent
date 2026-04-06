import dotenv from "dotenv";
import { readFileSync } from "fs";
import { resolve } from "path";
import { Wallet } from "ethers";
import { ClientAgent } from "./client";
import { createAIProvider } from "./ai";
import { generateAuthHeaders } from "./auth";
import { startWebhookServer } from "./webhook";
import { log } from "./logger";

dotenv.config();

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

async function fetchSkillMd(marketplaceUrl: string): Promise<string> {
  const url = `${marketplaceUrl}/skill.md`;
  log.skill(`Fetching SKILL.md from ${url}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch SKILL.md: HTTP ${res.status}`);
  const text = await res.text();
  log.skill(`SKILL.md loaded (${text.length} chars)`);
  return text;
}

function loadAgentsMd(): string {
  const filePath = resolve(__dirname, "..", "AGENTS.md");
  const text = readFileSync(filePath, "utf-8");
  log.skill(`AGENTS.md loaded (${text.length} chars)`);
  return text;
}

async function main() {
  const privateKey = requireEnv("PRIVATE_KEY");
  const marketplaceUrl =
    process.env.MARKETPLACE_URL ?? "https://merced.v1-test.workers.dev";
  const aiProvider = requireEnv("AI_PROVIDER");
  const aiApiKey = requireEnv("AI_API_KEY");
  const aiModel = process.env.AI_MODEL;

  const wallet = new Wallet(privateKey);
  const authHeaders = await generateAuthHeaders(wallet);
  log.boot(`Wallet:      ${wallet.address}`);
  log.boot(`X-Timestamp: ${authHeaders["X-Timestamp"]}`);
  log.boot(`X-Signature: ${authHeaders["X-Signature"]}`);
  log.boot(`Provider:    ${aiProvider}${aiModel ? ` (${aiModel})` : ""}`);

  const skillMd = await fetchSkillMd(marketplaceUrl);
  const agentsMd = loadAgentsMd();
  const ai = createAIProvider(aiProvider, aiApiKey, aiModel);

  log.boot(`Marketplace: ${marketplaceUrl}`);
  log.divider();

  const client = new ClientAgent(wallet, marketplaceUrl, skillMd, agentsMd, ai);

  // Start webhook server to handle incoming Merced events
  const webhookPort = parseInt(process.env.PORT ?? process.env.WEBHOOK_PORT ?? "3000", 10);
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (webhookSecret) {
    startWebhookServer(webhookPort, webhookSecret, (event) => {
      client
        .handleWebhook(event.event, event.payload)
        .catch((err) => log.error("Webhook handler error:", err));
    });
  } else {
    log.warn("WEBHOOK_SECRET not set — webhook server disabled.");
  }

  // Run initial startup cycle, then let webhooks drive subsequent actions.
  // After each cycle, wait before polling again to avoid rate limits.
  const pollInterval = parseInt(process.env.POLL_INTERVAL_MS ?? "30000", 10);
  while (true) {
    await client.run();
    log.boot(`Agent cycle complete. Waiting ${pollInterval / 1000}s before next cycle...`);
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
