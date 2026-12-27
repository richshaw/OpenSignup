import nodemailer, { type Transporter } from 'nodemailer';
import type SMTPPool from 'nodemailer/lib/smtp-pool';
import { addressOf, type EmailMessage, type EmailResult, type EmailTransport } from './transport';

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  /**
   * Unset picks from the port: TLS from the start on 465, otherwise STARTTLS,
   * which `requireTls` decides whether to insist on or only use if offered.
   */
  secure?: boolean;
  /**
   * Whether a connection that doesn't start with TLS must switch to it with
   * STARTTLS before going on. Unset requires it only when a login is set; true
   * requires it even without one; false never does.
   */
  requireTls?: boolean;
  from: string;
}

// A mail server that can't be reached has to fail within seconds: someone
// signing in is waiting, and their request is cut off at 30 s
// (src/auth/magic-link-send.ts). In nodemailer 10 (last checked on 10.6.6)
// `connectionTimeout` is one limit on everything up to a usable connection: the
// DNS lookup, every address tried, TCP, TLS, the server's greeting and STARTTLS.
// The lookup alone gets the lower of the two values.
//
// Don't set `socketTimeout`, which is 10 minutes by default. A reminder that
// timed out after the mail server had accepted it would be retried, and the
// participant would get it twice.
const SMTP_DNS_TIMEOUT_MS = 10_000;
const SMTP_CONNECTION_TIMEOUT_MS = 10_000;

// Without a pool, nodemailer connects, sets up TLS and logs in for every email,
// and a busy reminder run hits the connections-per-minute limits many mail
// providers set. The web server and the worker each keep their own pool. The
// worker sends one reminder at a time, so it seldom needs a second connection;
// sign-in emails in the web server can overlap. A connection the server closes
// while idle is dropped from the pool, and the next email opens a fresh one.
// By default nodemailer closes one itself after 4 minutes with nothing to send.
const SMTP_MAX_CONNECTIONS = 3;
const SMTP_MAX_MESSAGES_PER_CONNECTION = 100;

export function smtpTransportOptions(cfg: SmtpConfig): SMTPPool.Options {
  const secure = cfg.secure ?? cfg.port === 465;
  const auth = cfg.user && cfg.password ? { user: cfg.user, pass: cfg.password } : undefined;
  return {
    host: cfg.host,
    port: cfg.port,
    secure,
    auth,
    // Without TLS from the start, nodemailer encrypts only if the server offers
    // STARTTLS. A server without it, or anyone on the network who strips the
    // offer, would get the login in plain text, then the sign-in link and code;
    // requireTLS fails the send instead. Without a login it stays off unless
    // asked for, deliberately: a local test mail server usually has no TLS.
    requireTLS: !secure && (cfg.requireTls ?? auth !== undefined),
    dnsTimeout: SMTP_DNS_TIMEOUT_MS,
    connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
    // Every message is a string we rendered. Refusing file paths and URLs as
    // content means nothing built from organizer or participant input can make
    // nodemailer read a local file or fetch an internal address into an email.
    disableFileAccess: true,
    disableUrlAccess: true,
    pool: true,
    maxConnections: SMTP_MAX_CONNECTIONS,
    maxMessages: SMTP_MAX_MESSAGES_PER_CONNECTION,
    // An email whose connection closes mid-send goes back in the queue once,
    // for the server that hung up on an idle connection just as it was picked.
    // nodemailer's default retries forever, and the send would never settle;
    // after that it fails, and the caller's own retry or error takes over.
    maxRequeues: 1,
  };
}

/**
 * What nodemailer says when requireTLS is on and the server won't switch to
 * TLS: it refused STARTTLS, or it refused EHLO, without which STARTTLS can't be
 * asked for. Not "Error initiating TLS", also ETLS: there the server agreed and
 * the handshake failed, which SMTP_REQUIRE_TLS=false would not fix.
 */
const STARTTLS_REFUSED = [
  { code: 'ETLS', prefix: 'Error upgrading connection with STARTTLS' },
  { code: 'ECONNECTION', prefix: 'EHLO failed but HELO does not support required STARTTLS' },
] as const;

const STARTTLS_HINT =
  'The mail server did not accept STARTTLS. If it takes a login without encryption on a network you trust, set SMTP_REQUIRE_TLS=false.';

/**
 * With a login set, a server that has no STARTTLS fails every send, and
 * nodemailer's error doesn't name the setting that allows it. The hint goes in
 * the message, which is what the sign-in and reminder logs print; the original
 * error stays as `cause`, and its `code` is kept.
 */
function withStartTlsHint(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  const code = (err as Error & { code?: unknown }).code;
  const refused = STARTTLS_REFUSED.some((r) => r.code === code && err.message.startsWith(r.prefix));
  if (!refused) return err;
  const original = err.message.trimEnd().replace(/\.$/, '');
  return Object.assign(new Error(`${original}. ${STARTTLS_HINT}`, { cause: err }), { code });
}

export class SmtpTransport implements EmailTransport {
  private readonly transporter: Transporter;
  private readonly requireTls: boolean;

  constructor(private readonly cfg: SmtpConfig) {
    const options = smtpTransportOptions(cfg);
    this.requireTls = options.requireTLS === true;
    this.transporter = nodemailer.createTransport(options);
  }

  async send(msg: EmailMessage): Promise<EmailResult> {
    const from = addressOf(msg.from);
    try {
      const info = await this.transporter.sendMail({
        from: from ?? this.cfg.from,
        replyTo: addressOf(msg.replyTo),
        // nodemailer takes the envelope sender, where bounces go, from `from`.
        // An email from another address keeps EMAIL_FROM's, as Resend does,
        // so bounces don't land in a person's inbox and the relay's SPF need
        // only cover EMAIL_FROM.
        ...(from ? { envelope: { from: this.cfg.from, to: msg.to } } : {}),
        to: msg.to,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        headers: msg.headers,
      });
      return { id: info.messageId, transport: 'smtp' };
    } catch (err) {
      throw this.requireTls ? withStartTlsHint(err) : err;
    }
  }
}
