import "server-only";
import { resolveConnection } from "@/lib/integrations/connections";

const BREVO_EMAIL_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const DEFAULT_SENDER_NAME = "สาขาเทคโนโลยีสารสนเทศ";

export type BrevoSendEmailInput = {
  to: {
    email: string;
    name?: string | null;
  };
  subject: string;
  htmlContent: string;
  textContent: string;
};

export type BrevoSendEmailResult =
  | { status: "sent"; providerStatus: number }
  | { status: "skipped"; reason: "missing_env" }
  | { status: "failed"; providerStatus?: number; reason: string };

export async function sendBrevoTransactionalEmail(
  input: BrevoSendEmailInput
): Promise<BrevoSendEmailResult> {
  const brevo = await resolveConnection("brevo");
  const apiKey = brevo.enabled ? brevo.values.api_key : undefined;
  const senderEmail = brevo.enabled ? brevo.values.sender_email : undefined;
  const senderName = (brevo.enabled && brevo.values.sender_name) || DEFAULT_SENDER_NAME;

  if (!apiKey || !senderEmail) {
    return { status: "skipped", reason: "missing_env" };
  }

  try {
    const response = await fetch(BREVO_EMAIL_ENDPOINT, {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: {
          email: senderEmail,
          name: senderName,
        },
        to: [
          {
            email: input.to.email,
            ...(input.to.name ? { name: input.to.name } : {}),
          },
        ],
        subject: input.subject,
        htmlContent: input.htmlContent,
        textContent: input.textContent,
      }),
    });

    if (!response.ok) {
      return {
        status: "failed",
        providerStatus: response.status,
        reason: "brevo_non_2xx_response",
      };
    }

    return { status: "sent", providerStatus: response.status };
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.name : "brevo_request_failed",
    };
  }
}
