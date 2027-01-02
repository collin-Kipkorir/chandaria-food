import { randomUUID } from "node:crypto";
import { getDatabaseValue, getFirebaseAdminDatabase, objectToArray } from "../server-firebase.js";
import {
  buildInvitationStatusRecord,
  buildInvitationStatusKey,
  buildRealtimeDatabaseKey,
  hasReceivedInvitation,
  type InvitationStatusRecord,
} from "../invitation-eligibility.js";
import {
  filterApplicationsByMinimumAge,
  resolveMinimumApplicationAgeDays,
} from "../bulk-invitations.js";
import type { EmailLog, InterviewInvitation, JobApplication, Job } from "../types.ts";

const DEFAULT_INVITATION_SUBJECT =
  "Interview Invitation | {{job}} Position | {{companyName}}";
const BRAND_NAME = "AjiraConnect Kenya";
const DEFAULT_INVITATION_MESSAGE =
  "Hello {{name}},\n\nWe would like to invite you to interview for the {{job}} position in {{county}}. Interview date and venue will be communicated shortly. Please review the details and confirm your availability.\n\nPlease ensure you bring the following documents to the interview:\n1. Submit documents - {{documentUploadUrl}}\n2. Work Ethics / Labour Clearance - {{workEthicsUrl}}\n3. Food Handler Certificate - {{foodHandlerCertUrl}}\n\nThank you.";
function replacePlaceholders(template: string, data: Record<string, string>) {
  return template.replace(/{{\s*([^}]+)\s*}}/g, (_, key) => {
    const normalized = key.trim().toLowerCase();
    if (normalized.startsWith("link:")) {
      return `{{${key.trim()}}}`;
    }
    return data[normalized] ?? `{{${key.trim()}}}`;
  });
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderTextToHtml(message: string, invitationUrl?: string, invitationText?: string) {
  const escaped = escapeHtml(message);
  const withMarkdownLinks = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label, url) => {
    const safeLabel = escapeHtml(label.trim());
    const safeUrl = url.trim();
    return safeUrl
      ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${safeLabel}</a>`
      : safeLabel;
  });
  const withPlaceholders = withMarkdownLinks.replace(/\{\{link:([^}:]+):([^}]+)\}\}/g, (_match, label, url) => {
    const safeLabel = label.trim();
    const safeUrl = url.trim();
    const resolvedUrl = safeUrl || invitationUrl || "";
    const resolvedLabel = safeLabel || invitationText || "Open details";
    return resolvedUrl
      ? `<a href="${resolvedUrl}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${resolvedLabel}</a>`
      : resolvedLabel;
  });
  const withLinks = withPlaceholders.replace(/(https?:\/\/[^\s<]+)/g, (url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${url}</a>`;
  });
  const paragraphs = withLinks
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\n/g, "<br/>"))
    .filter(Boolean);

  return paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join("");
}

function buildHtmlBody(message: string, invitationUrl?: string, invitationText?: string) {
  const bodyHtml = renderTextToHtml(message, invitationUrl, invitationText);
  const linkHtml = invitationUrl
    ? `<p style="margin-top:12px;"><a href="${invitationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 14px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;">${invitationText ?? "Open details"}</a></p>`
    : "";
  return `<div style="font-family:system-ui, sans-serif;line-height:1.6;color:#111">${bodyHtml}${linkHtml}</div>`;
}

export async function getApplicantsData() {
  const applicationsValue = await getDatabaseValue<Record<string, unknown> | null>("applications");
  return objectToArray<JobApplication>(applicationsValue);
}

export async function getFiltersData() {
  const [jobsValue, appsValue] = await Promise.all([
    getDatabaseValue<Record<string, unknown> | null>("jobs"),
    getDatabaseValue<Record<string, unknown> | null>("applications"),
  ]);
  const jobs = objectToArray<Job>(jobsValue);
  const applications = objectToArray<JobApplication>(appsValue);
  const counties = Array.from(new Set(applications.map((app) => app.county ?? ""))).filter(Boolean);
  return { jobs, counties };
}

function buildInvitationRecipientKey(application: JobApplication) {
  const email = (application.applicantEmail ?? "").trim().toLowerCase();
  return `${application.jobId}:${application.userId?.trim() || email || application.id}`;
}

function toInvitationStatusRecords(value: Record<string, unknown> | null): InvitationStatusRecord[] {
  return objectToArray<InvitationStatusRecord>(value).filter((record) => Boolean(record.status));
}

export async function previewInvitationsData(body: {
  jobId?: string | null;
  county?: string | null;
  notYetSent?: boolean;
  minApplicationAgeDays?: unknown;
}) {
  const onlyNew = Boolean(body.notYetSent);
  const minApplicationAgeDays = resolveMinimumApplicationAgeDays(body.minApplicationAgeDays);
  const [applicationsValue, emailLogsValue, interviewsValue, inviteStatusesValue] = await Promise.all([
    getDatabaseValue<Record<string, unknown> | null>("applications"),
    getDatabaseValue<Record<string, unknown> | null>("emailLogs"),
    getDatabaseValue<Record<string, unknown> | null>("interviews"),
    getDatabaseValue<Record<string, unknown> | null>("bulkInviteStatus"),
  ]);
  const applications = objectToArray<JobApplication>(applicationsValue);
  const emailLogs = objectToArray<EmailLog>(emailLogsValue);
  const interviews = objectToArray<InterviewInvitation>(interviewsValue);
  const invitationStatuses = toInvitationStatusRecords(inviteStatusesValue);

  let matched = applications;
  if (body.jobId) matched = matched.filter((app) => app.jobId === body.jobId);
  if (body.county) matched = matched.filter((app) => app.county === body.county);
  matched = filterApplicationsByMinimumAge(matched, minApplicationAgeDays);

  const uniqueMatched = Array.from(
    matched.reduce<Map<string, JobApplication>>((map, app) => {
      const key = buildInvitationRecipientKey(app);
      if (!map.has(key)) map.set(key, app);
      return map;
    }, new Map()),
  ).map(([, app]) => app);

  const alreadyInvited = uniqueMatched.filter((app) =>
    hasReceivedInvitation(app, emailLogs, interviews, invitationStatuses),
  ).length;
  const toSend = onlyNew
    ? uniqueMatched.filter((app) => !hasReceivedInvitation(app, emailLogs, interviews, invitationStatuses)).length
    : uniqueMatched.length;

  return { matched: uniqueMatched.length, alreadyInvited, toSend };
}

export async function sendInvitationsData(body: {
  jobId?: string | null;
  county?: string | null;
  notYetSent?: boolean;
  applicationIds?: string[];
  subject: string;
  message: string;
  html?: string;
  invitationText?: string;
  invitationUrl?: string;
  interviewDate?: string;
  location?: string;
  documentUploadUrl?: string;
  workEthicsUrl?: string;
  foodHandlerCertUrl?: string;
  minApplicationAgeDays?: unknown;
}) {
  const minApplicationAgeDays = resolveMinimumApplicationAgeDays(body.minApplicationAgeDays);
  const requestId = `invite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  console.log(`[invites][${requestId}] request started`, {
    jobId: body.jobId ?? null,
    county: body.county ?? null,
    notYetSent: Boolean(body.notYetSent),
    minApplicationAgeDays: minApplicationAgeDays ?? null,
    applicationIds: body.applicationIds?.length ?? 0,
  });

  const [applicationsValue, emailLogsValue, interviewsValue, jobsValue, inviteStatusesValue] = await Promise.all([
    getDatabaseValue<Record<string, unknown> | null>("applications"),
    getDatabaseValue<Record<string, unknown> | null>("emailLogs"),
    getDatabaseValue<Record<string, unknown> | null>("interviews"),
    getDatabaseValue<Record<string, unknown> | null>("jobs"),
    getDatabaseValue<Record<string, unknown> | null>("bulkInviteStatus"),
  ]);
  const applications = objectToArray<JobApplication>(applicationsValue);
  const emailLogs = objectToArray<EmailLog>(emailLogsValue);
  const interviews = objectToArray<InterviewInvitation>(interviewsValue);
  const jobs = objectToArray<Job>(jobsValue);
  const invitationStatuses = toInvitationStatusRecords(inviteStatusesValue);
  console.log(`[invites][${requestId}] database records loaded`, {
    applications: applications.length,
    emailLogs: emailLogs.length,
    interviews: interviews.length,
    jobs: jobs.length,
    invitationStatuses: invitationStatuses.length,
  });

  const onlyNew = Boolean(body.notYetSent);

  let targets = applications;
  // If specific application IDs supplied, target only those
  if (Array.isArray(body.applicationIds) && body.applicationIds.length > 0) {
    const allowed = new Set(body.applicationIds.filter(Boolean));
    targets = targets.filter((app) => allowed.has(app.id ?? ""));
  }
  if (body.jobId) targets = targets.filter((app) => app.jobId === body.jobId);
  if (body.county) targets = targets.filter((app) => app.county === body.county);
  targets = filterApplicationsByMinimumAge(targets, minApplicationAgeDays);

  const uniqueTargets = Array.from(
    targets.reduce<Map<string, JobApplication>>((map, app) => {
      const key = buildInvitationRecipientKey(app);
      if (!map.has(key)) map.set(key, app);
      return map;
    }, new Map()),
  ).map(([, app]) => app);
  console.log(`[invites][${requestId}] target selection complete`, {
    applications: applications.length,
    filtered: targets.length,
    uniqueRecipients: uniqueTargets.length,
  });

  let filteredTargets = uniqueTargets;
  if (onlyNew) {
    const before = filteredTargets.length;
    filteredTargets = filteredTargets.filter((app) => !hasReceivedInvitation(app, emailLogs, interviews, invitationStatuses));
    const after = filteredTargets.length;
    console.log(`[invites][${requestId}][filter] filtered ${before - after} previously-invited applicants out of ${before}`);
  }
  console.log(`[invites][${requestId}] send loop ready`, {
    recipients: filteredTargets.length,
    onlyNew,
  });

  const recipients = filteredTargets.filter((application) =>
    Boolean(application.applicantEmail?.trim()),
  );
  const skipped = filteredTargets.length - recipients.length;
  if (recipients.length === 0) {
    return { requestId, batchId: null, queued: 0, sent: 0, skipped, failed: 0 };
  }

  const adminDb = getFirebaseAdminDatabase();
  if (!adminDb) {
    throw new Error("Invitation queue requires Firebase Admin credentials.");
  }

  const batchId = randomUUID();
  const createdAt = new Date().toISOString();
  const batchProgress = {
    id: batchId,
    status: "queued",
    total: recipients.length + skipped,
    pending: recipients.length,
    sent: 0,
    skipped,
    failed: 0,
    createdAt,
    updatedAt: createdAt,
    pauseReason: null,
  };
  const updates: Record<string, unknown> = {
    [`invitationBatchStatus/${batchId}`]: batchProgress,
    "settings/latestInvitationBatchId": batchId,
  };

  const resolvedSubjectTemplate = (body.subject ?? "").trim() || DEFAULT_INVITATION_SUBJECT;
  const resolvedMessage = (body.message ?? "").trim() || DEFAULT_INVITATION_MESSAGE;
  const hour = new Date().getHours();
  const greeting =
    hour >= 5 && hour < 12
      ? "Good morning"
      : hour >= 12 && hour < 17
        ? "Good afternoon"
        : hour >= 17 && hour < 22
          ? "Good evening"
          : "Hello";
  const defaultCertUrl = "https://kwcp-certificate.vercel.app/";

  recipients.forEach((application, index) => {
    const job = jobs.find((item) => item.id === application.jobId);
    const data = {
      name: application.applicantName,
      job: job?.title ?? "",
      county: application.county ?? "",
      interview_date: body.interviewDate ?? "",
      location: body.location ?? application.county ?? "",
      companyname: job?.companyName?.trim() || BRAND_NAME,
      sentdate: createdAt.slice(0, 10),
      greeting,
      hremail: "",
      documentuploadurl: body.documentUploadUrl ?? defaultCertUrl,
      workethicsurl: body.workEthicsUrl ?? defaultCertUrl,
      foodhandlercerturl: body.foodHandlerCertUrl ?? defaultCertUrl,
    };
    const subject = replacePlaceholders(resolvedSubjectTemplate, data);
    const personalized = replacePlaceholders(resolvedMessage, data);
    const html =
      body.html && typeof body.html === "string" && body.html.trim()
        ? replacePlaceholders(body.html, data)
        : buildHtmlBody(personalized, body.invitationUrl, body.invitationText);

    const recipientKey = buildRealtimeDatabaseKey(application.id);
    const interviewId = `${batchId}-${index}-invite`;
    const statusKey = buildInvitationStatusKey(application);
    const statusRecord = buildInvitationStatusRecord(application, "pending");
    const recipientPath = `invitationBatches/${batchId}/recipients/${recipientKey}`;
    const invitationStatusPath = `bulkInviteStatus/${buildRealtimeDatabaseKey(statusKey)}`;

    updates[recipientPath] = {
      id: recipientKey,
      applicationId: application.id,
      applicantName: application.applicantName,
      applicantEmail: application.applicantEmail.trim(),
      userId: application.userId ?? "",
      jobId: application.jobId,
      interviewId,
      interview: {
        id: interviewId,
        userId: application.userId ?? "",
        subject,
        applicationId: application.id,
        companyName: job?.companyName ?? "",
        jobTitle: job?.title ?? "",
        interviewDate: data.interview_date,
        interviewTime: "",
        venue: data.location,
        message: html,
        bannerImageUrl: "",
        status: "pending",
        createdAt,
      },
      subject,
      html,
      status: "queued",
      attempts: 0,
      createdAt,
    };
    updates[invitationStatusPath] = {
      id: statusKey,
      key: statusKey,
      ...statusRecord,
    };
  });

  await adminDb.ref().update(updates);
  console.log(`[invites][${requestId}] batch queued`, {
    batchId,
    queued: recipients.length,
    skipped,
  });
  return {
    requestId,
    batchId,
    queued: recipients.length,
    sent: 0,
    skipped,
    failed: 0,
    batch: batchProgress,
  };
}

export interface InvitationBatchStatus {
  id: string;
  status: "queued" | "processing" | "paused" | "completed" | "completed_with_failures";
  total: number;
  pending: number;
  sent: number;
  skipped: number;
  failed: number;
  createdAt: string;
  updatedAt: string;
  pauseReason?: string | null;
}

interface InvitationBatchRecipient {
  id: string;
  applicationId: string;
  applicantName: string;
  applicantEmail: string;
  userId: string;
  jobId: string;
  status: "queued" | "processing" | "sent" | "failed";
  attempts: number;
  interviewId: string;
  interview: InterviewInvitation;
}

function validateInvitationBatchId(batchId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    throw new Error("Invalid invitation batch ID.");
  }
}

export async function getInvitationBatchStatusData(batchId?: string | null) {
  let resolvedBatchId = batchId?.trim();
  if (!resolvedBatchId) {
    const settings = await getDatabaseValue<{ latestInvitationBatchId?: string } | null>(
      "settings",
    );
    resolvedBatchId = settings?.latestInvitationBatchId;
  }
  if (!resolvedBatchId) return null;
  validateInvitationBatchId(resolvedBatchId);
  return getDatabaseValue<InvitationBatchStatus | null>(`invitationBatchStatus/${resolvedBatchId}`);
}

export async function retryFailedInvitationsData(batchId: string) {
  validateInvitationBatchId(batchId);
  const adminDb = getFirebaseAdminDatabase();
  if (!adminDb) {
    throw new Error("Retrying invitation batches requires Firebase Admin credentials.");
  }

  const statusRef = adminDb.ref(`invitationBatchStatus/${batchId}`);
  const statusSnapshot = await statusRef.get();
  const status = statusSnapshot.val() as InvitationBatchStatus | null;
  if (!status) throw new Error("Invitation batch was not found.");

  const recipientsRef = adminDb.ref(`invitationBatches/${batchId}/recipients`);
  const failedSnapshot = await recipientsRef.orderByChild("status").equalTo("failed").get();
  const failedRecipients = objectToArray<InvitationBatchRecipient>(failedSnapshot.val());
  if (failedRecipients.length === 0 && status.status !== "paused") {
    throw new Error("This invitation batch has no failed recipients to retry.");
  }

  const updates: Record<string, unknown> = {};
  for (const recipient of failedRecipients) {
    const recipientPath = `invitationBatches/${batchId}/recipients/${recipient.id}`;
    const recipientKey = recipient.userId?.trim() || recipient.applicantEmail.trim().toLowerCase();
    const statusKey = `${recipientKey}::${recipient.jobId ?? "all"}`;
    updates[`${recipientPath}/status`] = "queued";
    updates[`${recipientPath}/lastError`] = null;
    updates[`${recipientPath}/updatedAt`] = new Date().toISOString();
    updates[`bulkInviteStatus/${buildRealtimeDatabaseKey(statusKey)}`] = {
      id: statusKey,
      key: statusKey,
      recipientKey,
      applicationId: recipient.applicationId,
      jobId: recipient.jobId ?? "all",
      status: "pending",
    };
  }

  const pending = status.pending + failedRecipients.length;
  const nextStatus: InvitationBatchStatus = {
    ...status,
    status: "queued",
    pending,
    failed: Math.max(0, status.failed - failedRecipients.length),
    updatedAt: new Date().toISOString(),
    pauseReason: null,
  };
  updates[`invitationBatchStatus/${batchId}`] = nextStatus;
  updates["emailWorkerStatus/provider"] = {
    paused: false,
    reason: null,
    updatedAt: new Date().toISOString(),
  };
  await adminDb.ref().update(updates);
  return nextStatus;
}

export async function getInterviewHistoryData() {
  const [interviewsValue, logsValue] = await Promise.all([
    getDatabaseValue<Record<string, unknown> | null>("interviews"),
    getDatabaseValue<Record<string, unknown> | null>("emailLogs"),
  ]);
  return {
    interviews: objectToArray<InterviewInvitation>(interviewsValue),
    emailLogs: objectToArray<EmailLog>(logsValue),
  };
}
