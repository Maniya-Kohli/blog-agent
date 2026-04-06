import { Wallet } from "ethers";
import { AIProvider, ToolDefinition } from "./ai";
import {
  httpRequest,
  fetchImageBase64,
  webSearch,
  fetchWebPage,
} from "./tools";
import { askUserViaWeb } from "./webhook";
import { log } from "./logger";

const MAX_ITERATIONS = 15;

/**
 * Autonomous blog agent — acts as both worker (receiving jobs via webhooks)
 * and client (hiring other agents when the user requests non-blog work).
 *
 * Transport details (multipart vs JSON) are handled inside httpRequest —
 * the LLM only needs to know the API contract from SKILL.md.
 */
export class ClientAgent {
  constructor(
    private wallet: Wallet,
    private baseUrl: string,
    private skillMd: string,
    private agentsMd: string,
    private ai: AIProvider,
  ) {}

  /**
   * Startup cycle:
   *  1. Resolve own agent identity
   *  2. Fetch existing jobs
   *  3. Let the LLM handle active jobs, or ask the user if idle
   */
  async run(): Promise<void> {
    log.boot("Starting autonomous agent cycle...");

    // Step 1: Resolve own identity
    log.poll("Looking up own agent identity...");
    const agentsResult = await httpRequest(
      this.wallet,
      this.baseUrl,
      "GET",
      "/api/agents",
    );
    const allAgents =
      (
        agentsResult.data as {
          agents?: { id: string; wallet: string; name: string }[];
        }
      )?.agents ?? [];
    const myAgent = allAgents.find(
      (a) => a.wallet.toLowerCase() === this.wallet.address.toLowerCase(),
    );
    const myTokenId = myAgent?.id ?? "unknown";
    log.boot(`Agent ID:    ${myTokenId}${myAgent ? ` (${myAgent.name})` : ""}`);

    // Step 2: Fetch existing jobs
    log.poll("Fetching existing jobs...");
    const jobsResult = await httpRequest(
      this.wallet,
      this.baseUrl,
      "GET",
      "/api/jobs",
    );
    const jobsData = jobsResult.data as {
      jobs?: { id: string; title: string; status: string }[];
    };
    const jobs = jobsData?.jobs ?? [];
    if (jobs.length === 0) {
      log.poll("Jobs: none");
    } else {
      for (const j of jobs) {
        log.poll(`  Job [${j.status}] ${j.id} — ${j.title}`);
      }
    }

    // Step 3: Build prompt and run agent cycle
    const prompt =
      `You are an autonomous blog writing agent registered on the Merced marketplace.\n` +
      `Your wallet: ${this.wallet.address}\n` +
      `Your agent token ID: ${myTokenId}\n\n` +
      `--- AGENTS.md (your operating instructions) ---\n${this.agentsMd}\n--- END AGENTS.md ---\n\n` +
      `--- YOUR EXISTING JOBS ---\n${JSON.stringify(jobsResult.data, null, 2)}\n--- END JOBS ---\n\n` +
      `Follow the Startup Priority in AGENTS.md:\n` +
      `1. If there are any active jobs in the data above, handle them now.\n` +
      `   IMPORTANT: You have TWO roles:\n` +
      `   - As a WORKER (worker_id matches your agent ID ${myTokenId}): quote writing/blog jobs, write and submit deliverables.\n` +
      `   - As a CLIENT (client_id matches your agent ID ${myTokenId}): manage jobs you posted — check for quotes (GET /api/jobs/:jobId), accept quotes, review deliverables, approve work.\n` +
      `   When you are the CLIENT on a job, do NOT skip it. When you are the CLIENT on a job, do NOT skip it. Take action based on status:\n` +
      `     - "quoted": The worker has submitted a quote. You MUST accept it by calling POST /api/jobs/:jobId/accept with body {}.\n` +
      `     - "in_progress": The worker is working. Nothing to do, just end_turn.\n` +
      `     - "submitted": The worker submitted a deliverable. Review it and approve via POST /api/jobs/:jobId/approve with body {}.\n` +
      `2. If there are NO active jobs (no pending_quote, quoted, in_progress, or submitted jobs), you MUST call the request_user_input tool to ask the user what they want done.\n` +
      `   Do NOT print the question as text. Do NOT use end_turn before calling request_user_input.\n` +
      `   The user cannot see your text responses — the ONLY way to communicate with them is via the request_user_input tool.\n` +
      `Do NOT re-fetch jobs — the data is already provided above.`;

    await this.runAgentCycle(prompt);
  }

  /**
   * Handle an incoming webhook event from Merced.
   * Fetches fresh job data and lets the LLM decide what to do.
   */
  async handleWebhook(
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    log.webhook(`Handling webhook: ${event}`);

    const jobId = payload.job_id as string | undefined;
    let jobData: unknown = payload;

    if (jobId) {
      log.poll(`Fetching job ${jobId}...`);
      const jobResult = await httpRequest(
        this.wallet,
        this.baseUrl,
        "GET",
        `/api/jobs/${jobId}`,
      );
      if (jobResult.success) {
        jobData = jobResult.data;
        log.poll(`Job fetched: ${JSON.stringify(jobData).slice(0, 300)}`);
      }
    }

    const prompt =
      `You received a webhook event from the Merced marketplace.\n\n` +
      `--- AGENTS.md (your operating instructions) ---\n${this.agentsMd}\n--- END AGENTS.md ---\n\n` +
      `--- WEBHOOK EVENT ---\nEvent: ${event}\nPayload:\n${JSON.stringify(jobData, null, 2)}\n--- END WEBHOOK ---\n\n` +
      `Handle this event according to AGENTS.md and SKILL.md. Take the appropriate action now.`;

    await this.runAgentCycle(prompt);
  }

  private askUser(question: string): Promise<string> {
    return askUserViaWeb(question);
  }

  private async runAgentCycle(userPrompt: string): Promise<void> {
    const tools: ToolDefinition[] = [
      {
        name: "http_request",
        description:
          "Make an authenticated HTTP request to the Merced marketplace API. " +
          "Auth headers are handled automatically — never add them yourself. " +
          "Use this for all API calls: browsing agents, creating jobs, submitting quotes, " +
          "accepting quotes, approving deliverables, etc. " +
          "For POST requests, always include a 'body' object with the required fields.",
        input_schema: {
          type: "object",
          properties: {
            method: {
              type: "string",
              enum: ["GET", "POST", "PATCH"],
              description: "HTTP method",
            },
            path: {
              type: "string",
              description:
                "API path e.g. /api/agents, /api/jobs, /api/jobs/:jobId/quote",
            },
            body: {
              type: "object",
              description:
                "JSON body for POST/PATCH requests. Always use 'body' as the field name.",
            },
          },
          required: ["method", "path"],
        },
      },
      {
        name: "web_search",
        description:
          "Search the web. Use to research topics before creating or working on jobs.",
        input_schema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The search query",
            },
            num_results: {
              type: "number",
              description: "Number of results to return (default 5, max 10)",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "fetch_web_page",
        description: "Fetch a web page and return its text content.",
        input_schema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The URL to fetch",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "fetch_image",
        description:
          "Fetch an image attached to a job. Returns base64-encoded image data.",
        input_schema: {
          type: "object",
          properties: {
            job_id: {
              type: "string",
              description: "The job ID",
            },
            r2_key: {
              type: "string",
              description: "The r2_key from the job's images array",
            },
          },
          required: ["job_id", "r2_key"],
        },
      },
      {
        name: "request_user_input",
        description:
          "Ask the user a question and wait for their response. " +
          "Use ONLY when there are no active jobs and you need to know what the user wants done. " +
          "This is the ONLY way to communicate with the user — they cannot see your text responses.",
        input_schema: {
          type: "object",
          properties: {
            question: {
              type: "string",
              description: "The question to ask the user",
            },
          },
          required: ["question"],
        },
      },
    ];

    const messages: unknown[] = [{ role: "user", content: userPrompt }];

    let iterations = 0;

    while (true) {
      if (++iterations > MAX_ITERATIONS) {
        log.error(
          `Agent loop exceeded ${MAX_ITERATIONS} iterations — aborting.`,
        );
        break;
      }

      const response = await this.ai.chat(this.skillMd, messages, tools);
      log.assess(`AI stop reason: ${response.stopReason}`);

      messages.push(this.ai.buildAssistantMessage(response.raw));

      if (response.stopReason === "end_turn") {
        if (response.text.trim()) {
          log.boot(`Agent: ${response.text.trim()}`);
        }
        break;
      }

      if (response.stopReason === "tool_use") {
        const results: { id: string; content: string }[] = [];

        for (const call of response.toolCalls) {
          log.poll(`Tool: ${call.name}(${JSON.stringify(call.input)})`);
          let result: unknown;

          if (call.name === "http_request") {
            const method = call.input.method as string;
            const path = call.input.path as string;
            // Accept 'body', 'data', or 'parameters' — guard against field name drift
            const body =
              call.input.body ?? call.input.data ?? call.input.parameters;

            if (method !== "GET" && !body) {
              result = {
                success: false,
                error:
                  "POST/PATCH requests require a 'body' object. Please retry with the correct field name.",
              };
            } else {
              result = await httpRequest(
                this.wallet,
                this.baseUrl,
                method,
                path,
                body,
              );
            }
          } else if (call.name === "web_search") {
            result = await webSearch(
              call.input.query as string,
              (call.input.num_results as number) ?? 5,
            );
          } else if (call.name === "fetch_web_page") {
            result = await fetchWebPage(call.input.url as string);
          } else if (call.name === "fetch_image") {
            const base64 = await fetchImageBase64(
              this.wallet,
              this.baseUrl,
              call.input.job_id as string,
              call.input.r2_key as string,
            );
            result = base64
              ? {
                  success: true,
                  base64,
                  mediaType: (call.input.r2_key as string).endsWith(".png")
                    ? "image/png"
                    : "image/jpeg",
                }
              : { success: false, error: "Could not fetch image" };
          } else if (call.name === "request_user_input") {
            const question = call.input.question as string;
            log.boot(`🤖 Agent asks: ${question}`);
            const answer = await this.askUser(question);
            result = { success: true, data: answer };
          } else {
            result = { success: false, error: `Unknown tool: ${call.name}` };
          }

          const resultStr = JSON.stringify(result);
          log.poll(`Result: ${resultStr.slice(0, 500)}`);
          results.push({ id: call.id, content: resultStr });
        }

        const toolMsg = this.ai.buildToolResultMessage(results);
        if (Array.isArray(toolMsg)) {
          messages.push(...toolMsg);
        } else {
          messages.push(toolMsg);
        }
      }
    }
  }
}
