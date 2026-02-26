import { createHmac, timingSafeEqual } from "crypto";
import { createServer, IncomingMessage, ServerResponse } from "http";
import { log } from "./logger";

export interface WebhookEvent {
  event: string;
  deliveryId: string;
  timestamp: string;
  payload: Record<string, unknown>;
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

export function startWebhookServer(
  port: number,
  secret: string,
  onEvent: (event: WebhookEvent) => void,
): void {
  const server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      if (
        req.method !== "POST" ||
        (req.url !== "/webhook" && req.url !== "/")
      ) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }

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
    },
  );

  server.listen(port, () => {
    log.boot(`Webhook server listening on port ${port}`);
  });
}
