import type { EmailProvider, EmailPayload } from "../EmailProvider";

const EMAILJS_API_URL = "https://api.emailjs.com/api/v1.0/email/send";

export class EmailJSProvider implements EmailProvider {
  private serviceId: string;
  private templateId: string;
  private publicKey: string;
  private privateKey: string | undefined;

  constructor() {
    const service = process.env.EMAILJS_SERVICE_ID;
    const template = process.env.EMAILJS_TEMPLATE_ID;
    const publicKey = process.env.EMAILJS_PUBLIC_KEY;
    const privateKey = process.env.EMAILJS_PRIVATE_KEY;
    
    if (!service || !template || !publicKey) {
      const missing = [];
      if (!service) missing.push("EMAILJS_SERVICE_ID");
      if (!template) missing.push("EMAILJS_TEMPLATE_ID");
      if (!publicKey) missing.push("EMAILJS_PUBLIC_KEY");
      const message = `${missing.join(", ")} environment variable(s) required for EmailJSProvider`;
      console.error(`[EmailJSProvider] Initialization failed: ${message}`, {
        service: service ? "set" : "MISSING",
        template: template ? "set" : "MISSING", 
        publicKey: publicKey ? "set" : "MISSING",
        privateKey: privateKey ? "set (for strict mode)" : "not set",
      });
      throw new Error(message);
    }
    this.serviceId = service;
    this.templateId = template;
    this.publicKey = publicKey;
    this.privateKey = privateKey;
  }

  async send(payload: EmailPayload) {
    const to = payload.to?.trim();
    const subject = payload.subject?.trim();
    const html = payload.html?.trim();

    if (!to || !subject || !html) {
      return {
        ok: false,
        error: "EmailJS requires non-empty to, subject, and html values",
      };
    }

    const templateParams = {
      subject,
      to_email: to,
      html,
    } as Record<string, unknown>;

    const body: Record<string, unknown> = {
      service_id: this.serviceId,
      template_id: this.templateId,
      user_id: this.publicKey,
      template_params: templateParams,
    };
    
    // Include private key if available (required for non-browser/strict mode)
    if (this.privateKey) {
      body.accessToken = this.privateKey;
    }

    try {
      console.log("[EmailJSProvider] request started", {
        recipient: to,
        templateId: this.templateId,
        subjectLength: subject.length,
        htmlLength: html.length,
        strictMode: Boolean(this.privateKey),
      });
      const res = await fetch(EMAILJS_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      const text = await res.text();
      console.log("[EmailJSProvider] response received", {
        status: res.status,
        ok: res.ok,
        responseLength: text.length,
      });
      
      if (!res.ok) {
        const errorMsg = `${res.status} ${text}`;
        console.error("[EmailJSProvider] send failed", {
          status: res.status,
          response: text,
        });
        return { ok: false, error: errorMsg };
      }
      
      console.log("[EmailJSProvider] email sent successfully", {
        recipient: to,
        status: res.status,
      });
      
      // Try to parse as JSON, but handle plain text responses (e.g., "OK")
      let info = null;
      try {
        info = text ? JSON.parse(text) : null;
      } catch {
        info = text; // If not JSON, just use the text response
      }
      
      return { ok: true, info };
    } catch (err: unknown) {
      const error = err as {
        status?: unknown;
        text?: unknown;
        message?: unknown;
      };
      const status = error.status;
      const text = error.text ?? error.message ?? String(err);
      console.error("[EmailJSProvider] Exception during send:", {
        status,
        text,
        error: err,
      });
      return {
        ok: false,
        error: status ? `${status} ${text}` : String(text),
      };
    }
  }
}
