import type { EmailPayload, EmailProvider } from "./EmailProvider.js";
import { MockProvider } from "./providers/MockProvider.js";

export class EmailService {
  private provider: EmailProvider | null = null;

  constructor() {
    // Delay provider creation to runtime to avoid bundler tree-shaking
    // when build-time env vars are not available.
  }

  private async createProvider(): Promise<EmailProvider> {
    const providerName = process.env.EMAIL_PROVIDER ?? "mock";
    console.log("[EmailService] provider selection", {
      providerName,
      emailjsConfigured:
        Boolean(process.env.EMAILJS_SERVICE_ID) &&
        Boolean(process.env.EMAILJS_TEMPLATE_ID) &&
        Boolean(process.env.EMAILJS_PUBLIC_KEY),
    });

    try {
      if (providerName === "emailjs") {
        console.log("[EmailService] creating EmailJS provider");
        const mod = await import("./providers/EmailJSProvider.js");
        return new mod.EmailJSProvider();
      }
      if (providerName === "ses") {
        console.log("[EmailService] creating Amazon SES provider");
        const mod = await import("./providers/AmazonSESProvider.js");
        return new mod.AmazonSESProvider();
      }
      if (providerName === "smtp") {
        console.log("[EmailService] creating SMTP provider");
        const mod = await import("./providers/SMTPProvider.js");
        return new mod.SMTPProvider();
      }
      console.warn("[EmailService] provider name not recognized; using MockProvider", {
        providerName,
      });
      return new MockProvider();
    } catch (error) {
      console.warn(
        `[EmailService] Failed to create '${providerName}' provider, falling back to MockProvider:`,
        error instanceof Error ? error.message : error,
      );
      return new MockProvider();
    }
  }

  async send(payload: EmailPayload) {
    if (!this.provider) {
      this.provider = await this.createProvider();
    }
    console.log("[EmailService] send started", {
      provider: this.provider.constructor.name,
      recipient: payload.to,
      subjectLength: payload.subject.length,
      htmlLength: payload.html.length,
    });
    return this.provider.send(payload);
  }
}
