import { addressOf, type EmailMessage, type EmailResult, type EmailTransport } from './transport';

export class ResendTransport implements EmailTransport {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(msg: EmailMessage): Promise<EmailResult> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: addressOf(msg.from) ?? this.from,
        to: [msg.to],
        reply_to: addressOf(msg.replyTo),
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        headers: msg.headers,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      // The status rides on the error too, so `isPermanentSendFailure` reads
      // it without parsing this message.
      throw Object.assign(new Error(`resend send failed (${res.status}): ${body}`), {
        status: res.status,
      });
    }
    const json = (await res.json()) as { id: string };
    return { id: json.id, transport: 'resend' };
  }
}
