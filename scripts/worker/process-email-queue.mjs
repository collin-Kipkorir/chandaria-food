#!/usr/bin/env node
/**
 * Polls invitation batches and legacy /emailQueue items in Firebase RTDB.
 */

import admin from "firebase-admin";

// Service account credentials are required for admin SDK. Use
// GOOGLE_APPLICATION_CREDENTIALS env var pointing to a JSON key file.
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.warn("GOOGLE_APPLICATION_CREDENTIALS not set — admin SDK may fail to initialize");
}

try {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    databaseURL: process.env.FIREBASE_DATABASE_URL || undefined,
  });
} catch (err) {
  console.error("Failed to initialize Firebase Admin SDK:", err);
  process.exit(1);
}

const db = admin.database();

async function sendEmail(payload) {
  console.log("Sending email to", payload.to, "subject:", payload.subject);
  const publicKey = process.env.EMAILJS_PUBLIC_KEY;
  if (process.env.EMAILJS_SERVICE_ID && process.env.EMAILJS_TEMPLATE_ID && publicKey) {
    try {
      const to = payload.to?.trim();
      const subject = payload.subject?.trim();
      const html = (payload.html ?? payload.body ?? "").trim();
      if (!to || !subject || !html) {
        return {
          ok: false,
          error: "EmailJS requires non-empty to, subject, and html values",
        };
      }

      const body = {
        service_id: process.env.EMAILJS_SERVICE_ID,
        template_id: process.env.EMAILJS_TEMPLATE_ID,
        user_id: publicKey,
        template_params: {
          subject,
          to_email: to,
          html,
        },
      };
      const privateKey = process.env.EMAILJS_PRIVATE_KEY;
      if (privateKey) body.accessToken = privateKey;

      const res = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const text = await res.text();
      if (!res.ok) {
        console.error("EmailJS send failed", res.status, text);
        return {
          ok: false,
          error: `${res.status} ${text}`,
          pauseBatch:
            res.status === 402 ||
            res.status === 429 ||
            /\b(quota|credits?|daily limit|monthly limit|rate limit)\b/i.test(text),
        };
      }
      return { ok: true, info: text };
    } catch (err) {
      console.error("EmailJS error:", {
        status: err?.status,
        text: err?.text,
        error: err,
      });
      return {
        ok: false,
        error: err?.status
          ? `${err.status} ${err.text ?? err.message ?? String(err)}`
          : String(err),
      };
    }
  }

  return {
    ok: false,
    pauseBatch: true,
    error: "EmailJS provider is not configured",
  };
}

const SEND_DELAY_MS = 1100;
const PROCESSING_LEASE_MS = 60_000;

function safeRealtimeDatabaseKey(value) {
  return Buffer.from(String(value).trim(), "utf8").toString("base64url");
}

function emailJsConfigured() {
  return Boolean(
    process.env.EMAILJS_SERVICE_ID &&
      process.env.EMAILJS_TEMPLATE_ID &&
      process.env.EMAILJS_PUBLIC_KEY,
  );
}

function statusKeyForRecipient(recipient) {
  const recipientKey =
    recipient.userId?.trim() ||
    recipient.applicantEmail?.trim().toLowerCase() ||
    recipient.applicationId;
  return `${recipientKey}::${recipient.jobId ?? "all"}`;
}

async function findActiveInvitationBatch() {
  for (const status of ["queued", "processing"]) {
    const snapshot = await db
      .ref("invitationBatchStatus")
      .orderByChild("status")
      .equalTo(status)
      .limitToFirst(1)
      .get();
    if (snapshot.exists()) {
      const [id, value] = Object.entries(snapshot.val())[0];
      return { id, ...value };
    }
  }
  return null;
}

async function claimNextInvitationRecipient(batchId) {
  const recipientsRef = db.ref(`invitationBatches/${batchId}/recipients`);
  const queued = await recipientsRef.orderByChild("status").equalTo("queued").limitToFirst(1).get();
  let candidate = queued.exists() ? Object.entries(queued.val())[0] : null;

  if (!candidate) {
    const processing = await recipientsRef
      .orderByChild("status")
      .equalTo("processing")
      .get();
    candidate =
      Object.entries(processing.val() || {}).find(
        ([, recipient]) => (recipient.leaseExpiresAt ?? 0) <= Date.now(),
      ) ?? null;
  }
  if (!candidate) return null;

  const [recipientKey] = candidate;
  const recipientRef = recipientsRef.child(recipientKey);
  const claim = await recipientRef.transaction(
    (recipient) => {
      if (!recipient) return;
      const queuedNow = recipient.status === "queued";
      const leaseExpired =
        recipient.status === "processing" && (recipient.leaseExpiresAt ?? 0) <= Date.now();
      if (!queuedNow && !leaseExpired) return;
      return {
        ...recipient,
        status: "processing",
        attempts: (recipient.attempts ?? 0) + 1,
        leaseExpiresAt: Date.now() + PROCESSING_LEASE_MS,
        updatedAt: new Date().toISOString(),
      };
    },
    undefined,
    false,
  );
  return claim.committed ? { key: recipientKey, ...claim.snapshot.val() } : null;
}

async function updateBatchProgress(batchId, result) {
  const batchRef = db.ref(`invitationBatchStatus/${batchId}`);
  await batchRef.transaction((batch) => {
    if (!batch) return;
    const pending = Math.max(0, (batch.pending ?? 0) - 1);
    const sent = (batch.sent ?? 0) + (result.ok ? 1 : 0);
    const failed = (batch.failed ?? 0) + (result.ok ? 0 : 1);
    const status = result.pauseBatch
      ? "paused"
      : pending === 0
        ? failed > 0
          ? "completed_with_failures"
          : "completed"
        : "queued";
    return {
      ...batch,
      status,
      pending,
      sent,
      failed,
      pauseReason: result.pauseBatch ? result.error : null,
      updatedAt: new Date().toISOString(),
    };
  });
}

async function processInvitationRecipient(batchId, recipient) {
  const sentAt = new Date().toISOString();
  const result = await sendEmail({
    to: recipient.applicantEmail,
    name: recipient.applicantName,
    subject: recipient.subject,
    html: recipient.html,
  });
  if (!result.ok && result.pauseBatch) {
    const pauseReason = result.error ?? "Email provider requested a pause.";
    await db.ref(`invitationBatchStatus/${batchId}`).update({
      status: "paused",
      pauseReason,
      updatedAt: new Date().toISOString(),
    });
    await db.ref("emailWorkerStatus/provider").set({
      paused: true,
      reason: pauseReason,
      updatedAt: new Date().toISOString(),
    });
  }
  const statusKey = statusKeyForRecipient(recipient);
  const logId = `${batchId}-${recipient.key}-${recipient.attempts}`;
  const recipientPath = `invitationBatches/${batchId}/recipients/${recipient.key}`;
  const statusPath = `bulkInviteStatus/${safeRealtimeDatabaseKey(statusKey)}`;
  const updatedStatus = {
    id: statusKey,
    key: statusKey,
    recipientKey: recipient.userId?.trim() || recipient.applicantEmail.trim().toLowerCase(),
    applicationId: recipient.applicationId,
    jobId: recipient.jobId ?? "all",
    status: result.ok ? "sent" : "failed",
    ...(result.ok ? { sentAt } : {}),
  };
  const updates = {
    [`${recipientPath}/status`]: result.ok ? "sent" : "failed",
    [`${recipientPath}/lastError`]: result.ok ? null : result.error ?? "Email send failed",
    [`${recipientPath}/leaseExpiresAt`]: null,
    [`${recipientPath}/updatedAt`]: sentAt,
    ...(result.ok ? { [`${recipientPath}/sentAt`]: sentAt } : {}),
    [`${statusPath}`]: updatedStatus,
    [`interviews/${recipient.interviewId}`]: {
      ...recipient.interview,
      id: recipient.interviewId,
      status: result.ok ? "pending" : "failed",
      createdAt: sentAt,
    },
    [`emailLogs/${logId}`]: {
      id: logId,
      campaignId: `bulk-invite:${recipient.jobId ?? "all"}:${recipient.userId || recipient.applicantEmail.toLowerCase()}`,
      userId: recipient.userId ?? "",
      applicationId: recipient.applicationId,
      status: result.ok ? "sent" : "failed",
      sentAt,
    },
  };
  await db.ref().update(updates);
  await updateBatchProgress(batchId, result);
  return result;
}

async function processInvitationBatchOnce() {
  const batch = await findActiveInvitationBatch();
  if (!batch) return 0;
  if (batch.status === "queued") {
    await db.ref(`invitationBatchStatus/${batch.id}`).update({
      status: "processing",
      updatedAt: new Date().toISOString(),
    });
  }
  const recipient = await claimNextInvitationRecipient(batch.id);
  if (!recipient) {
    const recipientsSnapshot = await db
      .ref(`invitationBatches/${batch.id}/recipients`)
      .get();
    const recipientStates = Object.values(recipientsSnapshot.val() || {});
    const hasQueued = recipientStates.some((item) => item.status === "queued");
    const hasProcessing = recipientStates.some((item) => item.status === "processing");
    if (!hasQueued && !hasProcessing) {
      const sent = recipientStates.filter((item) => item.status === "sent").length;
      const failed = recipientStates.filter((item) => item.status === "failed").length;
      await db.ref(`invitationBatchStatus/${batch.id}`).update({
        status: failed > 0 ? "completed_with_failures" : "completed",
        sent,
        failed,
        pending: 0,
        updatedAt: new Date().toISOString(),
      });
    }
    return 0;
  }

  const result = await processInvitationRecipient(batch.id, recipient);
  if (!result.ok && result.pauseBatch) {
    console.error("Invitation batch paused due to an email provider issue", {
      batchId: batch.id,
      recipient: recipient.applicantEmail,
      error: result.error,
    });
  }
  await new Promise((resolve) => setTimeout(resolve, SEND_DELAY_MS));
  return 1;
}

async function processOnce() {
  const providerStatus = await db.ref("emailWorkerStatus/provider").get();
  if (providerStatus.val()?.paused) return 0;

  const invitationsProcessed = await processInvitationBatchOnce();
  if (invitationsProcessed > 0) return invitationsProcessed;
  if (!emailJsConfigured()) return 0;

  const qRef = db.ref("emailQueue");
  const snap = await qRef.limitToFirst(50).get();
  if (!snap.exists()) return 0;
  const items = snap.val();
  const keys = Object.keys(items || {});
  let processed = 0;
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    const item = items[key];
    try {
      const res = await sendEmail(item);
      if (!res.ok && res.pauseBatch) {
        await db.ref("emailWorkerStatus/provider").set({
          paused: true,
          reason: res.error ?? "Email provider requested a pause.",
          updatedAt: new Date().toISOString(),
        });
        await db.ref(`emailLogs/${key}`).set({
          id: key,
          campaignId: item.meta?.campaignId ?? item.meta?.jobId ?? "emailQueue",
          userId: item.meta?.userId ?? item.to ?? "",
          applicationId: item.meta?.applicationId ?? null,
          interviewId: item.meta?.interviewId ?? null,
          status: "failed",
          sentAt: new Date().toISOString(),
        });
        break;
      }
      const log = {
        id: key,
        campaignId: item.meta?.campaignId ?? item.meta?.jobId ?? "emailQueue",
        userId: item.meta?.userId ?? item.to ?? "",
        applicationId: item.meta?.applicationId ?? null,
        interviewId: item.meta?.interviewId ?? null,
        status: res.ok ? "sent" : "failed",
        sentAt: new Date().toISOString(),
      };
      await db.ref(`emailLogs/${log.id}`).set(log);
      await db.ref(`emailQueue/${key}`).remove();
      processed++;
    } catch (err) {
      console.error("Failed to process queue item", key, err);
      // Mark as failed but keep item for retry or move to dead-letter later
      const log = {
        id: key,
        campaignId: item.meta?.campaignId ?? item.meta?.jobId ?? "emailQueue",
        userId: item.meta?.userId ?? item.to ?? "",
        applicationId: item.meta?.applicationId ?? null,
        interviewId: item.meta?.interviewId ?? null,
        status: "failed",
        sentAt: new Date().toISOString(),
      };
      await db.ref(`emailLogs/${log.id}`).set(log);
      // optionally remove or leave for retry
      await db.ref(`emailQueue/${key}`).remove();
    }
    if (index < keys.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    }
  }
  return processed;
}

async function loop() {
  console.log("Worker started — polling emailQueue");
  while (true) {
    try {
      const count = await processOnce();
      if (count === 0) await new Promise((r) => setTimeout(r, 5000));
    } catch (err) {
      console.error("Worker error", err);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

loop().catch((err) => {
  console.error("Uncaught worker error", err);
  process.exit(1);
});
