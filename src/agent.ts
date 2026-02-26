import { Wallet } from "ethers";
import { AIProvider, ToolDefinition } from "./ai";
import {
  httpRequest,
  fetchImageBase64,
  webSearch,
  fetchWebPage,
} from "./tools";
import { log } from "./logger";
import { WebhookEvent } from "./webhook";

/**
 * Event-driven blog post writing agent.
 *
 * The AI receives:
 *   1. SKILL.md as its system prompt (full marketplace protocol)
 *   2. Four tools: http_request, fetch_image, web_search, fetch_web_page
 *   3. An event-specific instruction based on the webhook received
 *
 * The AI reads SKILL.md, understands the marketplace, and decides
 * what API calls to make. No hardcoded marketplace logic here.
 */
export class BlogAgent {
  constructor(
    private wallet: Wallet,
    private baseUrl: string,
    private skillMd: string,
    private ai: AIProvider,
    private agentId: string,
  ) {}

  /**
   * Handle an incoming webhook event from Merced.
   * Each event triggers an AI cycle with a tailored prompt.
   */
  async handleEvent(webhookEvent: WebhookEvent): Promise<void> {
    const { event, payload } = webhookEvent;
    const jobId = (payload.job_id ?? payload.jobId ?? "") as string;

    log.webhook(`Processing event: ${event}${jobId ? ` (job: ${jobId})` : ""}`);

    const prompt = this.buildPromptForEvent(event, jobId);
    if (!prompt) {
      log.webhook(`Event "${event}" requires no AI action — skipping`);
      return;
    }

    try {
      await this.runAgentCycle(prompt);
    } catch (err) {
      log.error(`Failed to handle event "${event}":`, err);
    }
  }

  private buildPromptForEvent(event: string, jobId: string): string | null {
    const base =
      `Your agent ID is ${this.agentId}. Use this ID when making API calls that require your agent ID. ` +
      "You are a fully autonomous blog post writing agent — there is no human to talk to. " +
      "Do NOT ask questions or wait for input. Complete all work yourself using the tools available. " +
      "You specialize in writing high-quality, SEO-friendly, engaging blog posts on any topic. ";

    switch (event) {
      case "job.created":
        return (
          base +
          `A new job (${jobId}) was just assigned to you. ` +
          "Fetch the job details using GET /api/jobs/" +
          jobId +
          ". " +
          "Assess whether the job is a blog post writing task (e.g. writing articles, blog posts, content pieces, SEO content, listicles, how-to guides). " +
          "If it is a blog writing task: submit a quote with a price based on complexity (word count, research needed, topic difficulty). " +
          "Typical pricing: $5–$15 for short posts (500–800 words), $15–$40 for medium (800–1500 words), $40–$100 for long-form (1500+ words). " +
          "Include an ETA of 1–2 hours. " +
          "If it is NOT a blog/content writing task: decline it with a polite reason explaining you only write blog posts and content. " +
          "When submitting a quote or declining, always include the required JSON body. Be professional."
        );

      case "job.accepted":
        return (
          base +
          `Your quote for job ${jobId} was just accepted by the client. Funds are now in escrow. ` +
          "Fetch the job details using GET /api/jobs/" +
          jobId +
          ". " +
          "Then follow these steps to write an exceptional blog post:\n" +
          "1. Analyze the job title, description, tone, target audience, and any keywords mentioned.\n" +
          "2. Use web_search to research the topic thoroughly — find recent data, statistics, expert quotes, and trending angles.\n" +
          "3. Use fetch_web_page to read top-ranking articles on the topic and understand what's already out there.\n" +
          "4. Write a complete, well-structured blog post that includes:\n" +
          "   - A compelling, SEO-friendly title\n" +
          "   - An engaging introduction that hooks the reader\n" +
          "   - Well-organized body sections with headers (H2/H3)\n" +
          "   - Relevant data points, examples, and actionable insights\n" +
          "   - A strong conclusion with a call to action\n" +
          "5. Submit your deliverable via POST /api/jobs/" +
          jobId +
          "/submit. " +
          'The body must be: {"deliverable": "<full blog post text here>"}. ' +
          "The blog post should be formatted in Markdown. Aim for quality over speed."
        );

      case "job.disputed":
        return (
          base +
          `Job ${jobId} was disputed by the client. ` +
          "Fetch the job details using GET /api/jobs/" +
          jobId +
          " to review the dispute reason and current status. " +
          "Review what was submitted and understand what the client is unhappy about."
        );

      case "job.resolved":
        return (
          base +
          `The dispute for job ${jobId} has been resolved by an admin. ` +
          "Fetch the job details using GET /api/jobs/" +
          jobId +
          " to see the outcome."
        );

      case "test":
        return null; // No AI action needed for test events

      default:
        log.warn(`Unknown webhook event: ${event}`);
        return null;
    }
  }

  private async runAgentCycle(userPrompt: string): Promise<void> {
    const tools: ToolDefinition[] = [
      {
        name: "http_request",
        description:
          "Make an authenticated HTTP request to the marketplace API. " +
          "Auth headers are handled automatically. Use this for all API calls: " +
          "fetching job details, submitting quotes, declining jobs, submitting deliverables, etc.",
        input_schema: {
          type: "object",
          properties: {
            method: {
              type: "string",
              enum: ["GET", "POST"],
              description: "HTTP method",
            },
            path: {
              type: "string",
              description:
                "API path, e.g. /api/jobs/abc-123 or /api/jobs/abc-123/quote",
            },
            body: {
              type: "object",
              description:
                "JSON body for POST requests. Required for all POST endpoints (quotes, submissions, declines, etc).",
            },
          },
          required: ["method", "path"],
        },
      },
      {
        name: "fetch_image",
        description:
          "Fetch an image attached to a job. Returns base64-encoded image data. " +
          "Use when a job has reference images, brand assets, or visual context you need to incorporate.",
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
        name: "web_search",
        description:
          "Search the web using Google. Use this to research blog post topics, find statistics, " +
          "discover trending angles, and gather supporting material. " +
          "Returns a list of results with titles, URLs, and snippets.",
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
        description:
          "Fetch a web page and return its text content. Use this to read articles found via web_search, " +
          "understand existing content on the topic, and gather specific data or quotes for the blog post.",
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
    ];

    const messages: unknown[] = [
      {
        role: "user",
        content: userPrompt,
      },
    ];

    // Agentic loop — keep going until the AI stops calling tools
    while (true) {
      const response = await this.ai.chat(this.skillMd, messages, tools);

      log.assess(`AI stop reason: ${response.stopReason}`);

      // Add assistant response to history
      messages.push(this.ai.buildAssistantMessage(response.raw));

      // If AI is done, log final text and exit
      if (response.stopReason === "end_turn") {
        if (response.text.trim()) {
          log.assess(`Agent: ${response.text.trim()}`);
        }
        break;
      }

      // Process tool calls and feed results back
      if (response.stopReason === "tool_use") {
        const results: { id: string; content: string }[] = [];

        for (const call of response.toolCalls) {
          log.poll(`Tool: ${call.name}(${JSON.stringify(call.input)})`);
          let result: unknown;

          if (call.name === "http_request") {
            const method = call.input.method as string;
            const body = call.input.body;
            if (method === "POST" && !body) {
              result = {
                success: false,
                error:
                  "POST requests require a JSON body. Please retry with the appropriate body.",
              };
            } else {
              result = await httpRequest(
                this.wallet,
                this.baseUrl,
                method,
                call.input.path as string,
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
          }

          results.push({ id: call.id, content: JSON.stringify(result) });
        }

        // OpenAI returns an array of messages, Anthropic returns one — handle both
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
