import {
  getInvitationBatchStatusData,
  retryFailedInvitationsData,
} from "../../src/lib/api/interviews.api.js";

type BatchRequest = {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
};

type BatchResponse = {
  setHeader(name: string, value: string): void;
  status(code: number): BatchResponse;
  json(body: unknown): void;
  end(): void;
};

function parseBody(body: unknown): Record<string, unknown> {
  let parsed = body ?? {};
  if (typeof parsed === "string") {
    parsed = parsed.trim() ? JSON.parse(parsed) : {};
  } else if (parsed instanceof Uint8Array || Buffer.isBuffer(parsed)) {
    const text = parsed.toString().trim();
    parsed = text ? JSON.parse(text) : {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Request body must be an object.");
  }
  return parsed as Record<string, unknown>;
}

export default async function handler(req: BatchRequest, res: BatchResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  try {
    if (req.method === "GET") {
      const batchId = typeof req.query?.batchId === "string" ? req.query.batchId : undefined;
      const batch = await getInvitationBatchStatusData(batchId);
      res
        .status(batch ? 200 : 404)
        .json(batch ? { batch } : { error: "No invitation batch found." });
      return;
    }

    if (req.method === "POST") {
      const body = parseBody(req.body);
      const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
      const batch = await retryFailedInvitationsData(batchId);
      res.status(200).json({ batch });
      return;
    }

    res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: message });
  }
}
