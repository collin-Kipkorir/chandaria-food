#!/usr/bin/env node
/**
 * Worker scaffold: poll /emailQueue in Firebase Realtime Database, process
 * items, write results to /emailLogs, and remove processed queue entries.
 *
 * THIS IS A SCAFFOLD. Replace the sendEmail stub with a real provider
 * (SendGrid, SES, Mailgun) and secure credentials via environment variables
 * or a secret store. In production run this as a managed worker (Cloud Run
 * / VM) or use Firebase Cloud Functions.
 */

import admin from "firebase-admin";
import path from "path";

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
  // Prefer EmailJS when configured
  const publicKey = process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID;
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
        return { ok: false, error: `${res.status} ${text}` };
      }
      return { ok: true, info: text ? JSON.parse(text) : null };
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

  // Fallback stub when no EmailJS config provided
  await new Promise((r) => setTimeout(r, 300));
  return { ok: true, info: "stub" };
}

async function processOnce() {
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
