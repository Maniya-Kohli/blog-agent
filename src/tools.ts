import { Wallet } from "ethers";
import { generateAuthHeaders } from "./auth";
import { log } from "./logger";

export interface ToolResult {
  success: boolean;
  status?: number;
  data?: unknown;
  error?: string;
}

/**
 * Generic HTTP tool given to the AI.
 * The AI reads SKILL.md and decides what URL, method, and body to use.
 * Auth headers are injected automatically — the AI never touches the private key.
 * POST /api/jobs is transparently handled as multipart/form-data.
 */
export async function httpRequest(
  wallet: Wallet,
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<ToolResult> {
  const url = `${baseUrl}${path}`;
  const authHeaders = await generateAuthHeaders(wallet);

  log.poll(`  → ${method} ${path}`);
  log.poll(`  Headers: ${JSON.stringify(authHeaders)}`);
  if (body) {
    log.poll(`  Body: ${JSON.stringify(body)}`);
  }

  try {
    let fetchOptions: RequestInit;

    if (method === "POST" && path === "/api/jobs" && body) {
      // This endpoint requires multipart/form-data — handled transparently
      // so the LLM never needs to know about the transport detail
      const formData = new FormData();
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        formData.append(k, String(v));
      }
      fetchOptions = {
        method,
        headers: { ...authHeaders },
        // Do NOT set Content-Type — fetch sets it automatically with the boundary
        body: formData,
      };
      log.poll(`  Content-Type: multipart/form-data`);
    } else {
      fetchOptions = {
        method,
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: body ? JSON.stringify(body) : undefined,
      };
      log.poll(`  Content-Type: application/json`);
    }

    log.poll(`  Full URL: ${url}`);
    const res = await fetch(url, fetchOptions);

    const text = await res.text();
    log.poll(`  ← ${res.status} ${path}`);
    log.poll(`  Response: ${text.slice(0, 1000)}`);

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }

    if (!res.ok) {
      return { success: false, status: res.status, error: text };
    }

    return { success: true, status: res.status, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`  ✗ ${method} ${path} failed:`, msg);
    return { success: false, error: msg };
  }
}

/**
 * Web search using Google Custom Search API.
 * Allows the AI to research topics for jobs.
 */
export async function webSearch(
  query: string,
  numResults: number = 5,
): Promise<ToolResult> {
  const apiKey = process.env.GOOGLE_API_KEY;
  const cx = process.env.GOOGLE_CSE_ID;

  if (!apiKey || !cx) {
    return {
      success: false,
      error: "GOOGLE_API_KEY and GOOGLE_CSE_ID must be set in .env",
    };
  }

  const url = `https://www.googleapis.com/customsearch/v1?key=${apiKey}&cx=${cx}&q=${encodeURIComponent(query)}&num=${numResults}`;
  log.poll(`  🔍 Searching: "${query}"`);

  try {
    const res = await fetch(url);
    if (!res.ok) {
      const text = await res.text();
      log.warn(`  Search failed: ${res.status}`);
      return { success: false, status: res.status, error: text };
    }

    const data = (await res.json()) as {
      items?: { title: string; link: string; snippet: string }[];
    };

    const results = (data.items ?? []).map((item) => ({
      title: item.title,
      url: item.link,
      snippet: item.snippet,
    }));

    log.poll(`  🔍 Found ${results.length} results`);
    return { success: true, data: results };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`  Search error:`, msg);
    return { success: false, error: msg };
  }
}

/**
 * Fetch a web page and return its text content.
 * Allows the AI to read pages found via search.
 */
export async function fetchWebPage(url: string): Promise<ToolResult> {
  log.poll(`  🌐 Fetching: ${url}`);

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "ResearchAgent/1.0" },
    });
    if (!res.ok) {
      log.warn(`  Fetch failed: ${res.status}`);
      return {
        success: false,
        status: res.status,
        error: `HTTP ${res.status}`,
      };
    }

    let text = await res.text();
    // Strip HTML tags for a rough plain-text extraction
    text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
    text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
    text = text.replace(/<[^>]+>/g, " ");
    text = text.replace(/\s+/g, " ").trim();
    // Truncate to avoid blowing up context
    if (text.length > 8000) text = text.slice(0, 8000) + "... [truncated]";

    log.poll(`  🌐 Fetched ${text.length} chars`);
    return { success: true, data: text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`  Fetch error:`, msg);
    return { success: false, error: msg };
  }
}

/**
 * Fetch a job image and return it as base64.
 * Separate from httpRequest because images are binary, not JSON.
 */
export async function fetchImageBase64(
  wallet: Wallet,
  baseUrl: string,
  jobId: string,
  r2Key: string,
): Promise<string | null> {
  const encodedKey = encodeURIComponent(r2Key);
  const url = `${baseUrl}/api/jobs/${jobId}/images/${encodedKey}`;
  const authHeaders = await generateAuthHeaders(wallet);

  log.image(`  Fetching image: ${r2Key}`);

  try {
    const res = await fetch(url, { headers: authHeaders });
    if (!res.ok) {
      log.warn(`  Failed to fetch image ${r2Key}: ${res.status}`);
      return null;
    }
    const buffer = await res.arrayBuffer();
    return Buffer.from(buffer).toString("base64");
  } catch (err) {
    log.warn(`  Image fetch error:`, err);
    return null;
  }
}
