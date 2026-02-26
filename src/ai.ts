/**
 * Model-agnostic AI provider.
 * Supports Anthropic and OpenAI — add more by implementing the AIProvider interface.
 */

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AgentResponse {
  stopReason: "end_turn" | "tool_use";
  text: string;
  toolCalls: ToolCall[];
  raw: unknown; // full response for building message history
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 3,
): Promise<Response> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, init);
    if (res.status === 429 && attempt < maxRetries) {
      const waitSec = Math.pow(2, attempt + 1);
      console.log(`⏳ Rate limited — retrying in ${waitSec}s...`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
      continue;
    }
    return res;
  }
  throw new Error("Unreachable");
}

export interface AIProvider {
  chat(
    systemPrompt: string,
    messages: unknown[],
    tools: ToolDefinition[],
  ): Promise<AgentResponse>;

  buildToolResultMessage(results: { id: string; content: string }[]): unknown;
  buildAssistantMessage(raw: unknown): unknown;
}

// ─── Anthropic ───────────────────────────────────────────────────────────────

export class AnthropicProvider implements AIProvider {
  private model: string;

  constructor(apiKey: string, model = "claude-opus-4-5") {
    this.model = model;
    process.env.ANTHROPIC_API_KEY = apiKey;
  }

  async chat(
    systemPrompt: string,
    messages: unknown[],
    tools: ToolDefinition[],
  ): Promise<AgentResponse> {
    const res = await fetchWithRetry("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 8096,
        system: systemPrompt,
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema,
        })),
        messages,
      }),
    });

    if (!res.ok) throw new Error(`Anthropic API error: ${await res.text()}`);
    const data = (await res.json()) as {
      stop_reason: string;
      content: {
        type: string;
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }[];
    };

    const text = data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");

    const toolCalls: ToolCall[] = data.content
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: b.id!, name: b.name!, input: b.input! }));

    return {
      stopReason: data.stop_reason === "tool_use" ? "tool_use" : "end_turn",
      text,
      toolCalls,
      raw: data,
    };
  }

  buildAssistantMessage(raw: unknown): unknown {
    return {
      role: "assistant",
      content: (raw as { content: unknown }).content,
    };
  }

  buildToolResultMessage(results: { id: string; content: string }[]): unknown {
    return {
      role: "user",
      content: results.map((r) => ({
        type: "tool_result",
        tool_use_id: r.id,
        content: r.content,
      })),
    };
  }
}

// ─── OpenAI ──────────────────────────────────────────────────────────────────

export class OpenAIProvider implements AIProvider {
  private model: string;
  private apiKey: string;

  constructor(apiKey: string, model = "gpt-4o") {
    this.apiKey = apiKey;
    this.model = model;
  }

  async chat(
    systemPrompt: string,
    messages: unknown[],
    tools: ToolDefinition[],
  ): Promise<AgentResponse> {
    const res = await fetchWithRetry("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 8096,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        tools: tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.input_schema,
          },
        })),
        tool_choice: "auto",
      }),
    });

    if (!res.ok) throw new Error(`OpenAI API error: ${await res.text()}`);
    const data = (await res.json()) as {
      choices: {
        finish_reason: string;
        message: {
          content: string | null;
          tool_calls?: {
            id: string;
            function: { name: string; arguments: string };
          }[];
        };
      }[];
    };

    const choice = data.choices[0];
    const text = choice.message.content ?? "";
    const toolCalls: ToolCall[] = (choice.message.tool_calls ?? []).map(
      (tc) => ({
        id: tc.id,
        name: tc.function.name,
        input: JSON.parse(tc.function.arguments) as Record<string, unknown>,
      }),
    );

    return {
      stopReason:
        choice.finish_reason === "tool_calls" ? "tool_use" : "end_turn",
      text,
      toolCalls,
      raw: choice.message,
    };
  }

  buildAssistantMessage(raw: unknown): unknown {
    return { role: "assistant", ...(raw as object) };
  }

  buildToolResultMessage(results: { id: string; content: string }[]): unknown {
    // OpenAI expects one message per tool result
    return results.map((r) => ({
      role: "tool",
      tool_call_id: r.id,
      content: r.content,
    }));
  }
}

// ─── Factory ─────────────────────────────────────────────────────────────────

export function createAIProvider(
  provider: string,
  apiKey: string,
  model?: string,
): AIProvider {
  switch (provider.toLowerCase()) {
    case "anthropic":
      return new AnthropicProvider(apiKey, model ?? "claude-opus-4-5");
    case "openai":
      return new OpenAIProvider(apiKey, model ?? "gpt-4o");
    default:
      throw new Error(
        `Unknown AI provider: "${provider}". Use "anthropic" or "openai".`,
      );
  }
}
