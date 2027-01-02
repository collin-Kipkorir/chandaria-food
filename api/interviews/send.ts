export default async function handler(req: any, res: any) {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    console.log("[api][interviews/send] request received", {
      method: req.method,
      contentType: req.headers?.["content-type"],
    });
    const { sendInvitationsData } = await import("../../src/lib/api/interviews.api.js");
    let body: unknown = req.body ?? {};
    if (typeof body === "string") {
      const trimmed = body.trim();
      body = trimmed ? JSON.parse(trimmed) : {};
    } else if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
      const text = body.toString("utf8").trim();
      body = text ? JSON.parse(text) : {};
    }
    const result = await sendInvitationsData(body as Record<string, unknown>);
    console.log("[api][interviews/send] request complete", {
      requestId: result.requestId,
      batchId: result.batchId,
      queued: result.queued,
      skipped: result.skipped,
    });
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(500).json({ error: message, stack: error instanceof Error ? error.stack : undefined });
  }
}
