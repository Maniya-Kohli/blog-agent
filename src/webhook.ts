import { createHmac, timingSafeEqual } from "crypto";
import { createServer, IncomingMessage, ServerResponse } from "http";
import { log } from "./logger";

export interface WebhookEvent {
  event: string;
  deliveryId: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

// --- Pending question queue for web-based user input ---
let pendingQuestion: string | null = null;
let pendingResolve: ((answer: string) => void) | null = null;

export function askUserViaWeb(question: string): Promise<string> {
  pendingQuestion = question;
  log.boot(`Waiting for user answer via web UI...`);
  return new Promise((resolve) => {
    pendingResolve = resolve;
  });
}

function verifySignature(
  secret: string,
  rawBody: Buffer,
  signature: string,
): boolean {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  try {
    return timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(signature, "hex"),
    );
  } catch {
    return false;
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Blog Agent</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0a; color: #e0e0e0; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
    .container { max-width: 500px; width: 90%; }
    h1 { font-size: 1.4rem; margin-bottom: 1.5rem; color: #fff; }
    #status { padding: 1rem; border-radius: 8px; background: #1a1a1a; border: 1px solid #333; margin-bottom: 1rem; min-height: 60px; }
    #question { font-size: 1.1rem; line-height: 1.5; }
    .waiting { color: #888; font-style: italic; }
    textarea { width: 100%; padding: 0.75rem; border-radius: 8px; border: 1px solid #333; background: #1a1a1a; color: #e0e0e0; font-size: 1rem; resize: vertical; min-height: 80px; margin-bottom: 0.75rem; }
    textarea:focus { outline: none; border-color: #4a9eff; }
    button { width: 100%; padding: 0.75rem; border-radius: 8px; border: none; background: #4a9eff; color: #fff; font-size: 1rem; cursor: pointer; font-weight: 600; }
    button:hover { background: #3a8eef; }
    button:disabled { background: #333; cursor: not-allowed; }
    #form { display: none; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Blog Agent</h1>
    <div id="status"><p id="question" class="waiting">Connecting...</p></div>
    <div id="form">
      <textarea id="answer" placeholder="Type your answer..."></textarea>
      <button id="submit" onclick="submitAnswer()">Submit</button>
    </div>
  </div>
  <script>
    async function poll() {
      try {
        const res = await fetch('/api/pending-question');
        const data = await res.json();
        const q = document.getElementById('question');
        const form = document.getElementById('form');
        if (data.question) {
          q.textContent = data.question;
          q.className = '';
          form.style.display = 'block';
        } else {
          q.textContent = 'No pending questions. Agent is working...';
          q.className = 'waiting';
          form.style.display = 'none';
        }
      } catch {}
      setTimeout(poll, 2000);
    }
    async function submitAnswer() {
      const input = document.getElementById('answer');
      const btn = document.getElementById('submit');
      const answer = input.value.trim();
      if (!answer) return;
      btn.disabled = true;
      try {
        await fetch('/api/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answer })
        });
        input.value = '';
        document.getElementById('question').textContent = 'Answer submitted! Waiting for agent...';
        document.getElementById('question').className = 'waiting';
        document.getElementById('form').style.display = 'none';
      } catch {}
      btn.disabled = false;
    }
    poll();
  </script>
</body>
</html>`;

export function startWebhookServer(
  port: number,
  secret: string,
  onEvent: (event: WebhookEvent) => void,
): void {
  const server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      // --- Web UI routes ---
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(HTML_PAGE);
        return;
      }

      if (req.method === "GET" && req.url === "/api/pending-question") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ question: pendingQuestion }));
        return;
      }

      if (req.method === "POST" && req.url === "/api/answer") {
        const rawBody = await readBody(req);
        try {
          const { answer } = JSON.parse(rawBody.toString("utf-8"));
          if (answer && pendingResolve) {
            log.boot(`User answered via web: ${answer}`);
            pendingResolve(answer);
            pendingResolve = null;
            pendingQuestion = null;
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: true }));
          } else {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "No pending question or empty answer" }));
          }
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid JSON" }));
        }
        return;
      }

      // --- Webhook route ---
      if (req.method === "POST" && req.url === "/webhook") {
        const rawBody = await readBody(req);

        const signature = req.headers["x-merced-signature"] as string | undefined;
        if (!signature || !verifySignature(secret, rawBody, signature)) {
          log.warn("Webhook signature verification failed");
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid signature" }));
          return;
        }

        // Respond 200 immediately — process async
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ received: true }));

        const eventName = (req.headers["x-merced-event"] as string) ?? "unknown";
        const deliveryId = (req.headers["x-merced-delivery"] as string) ?? "";
        const timestamp = (req.headers["x-merced-timestamp"] as string) ?? "";

        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(rawBody.toString("utf-8"));
        } catch {
          log.warn("Webhook body is not valid JSON");
          return;
        }

        log.webhook(`Received event: ${eventName} (delivery: ${deliveryId})`);

        onEvent({ event: eventName, deliveryId, timestamp, payload });
        return;
      }

      // --- Fallback ---
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    },
  );

  server.listen(port, "0.0.0.0", () => {
    log.boot(`Webhook server listening on 0.0.0.0:${port}`);
  });
}
