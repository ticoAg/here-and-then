import { OTP_EXPIRES_IN_SECONDS, resolveLanguage, type Language } from '@hereandthen/core';

/** What `sendLoginCode` needs from the Worker's environment. */
export type MailEnv = {
  ENVIRONMENT?: 'dev' | 'prod';
  /** Resend API key. Without it, `dev` logs the code and every other environment fails. */
  RESEND_API_KEY?: string;
  /** `From` of the mail, on a domain verified in Resend. */
  MAIL_FROM?: string;
};

const RESEND_URL = 'https://api.resend.com/emails';
const MINUTES = OTP_EXPIRES_IN_SECONDS / 60;

/** The UI language a request asks for (`Accept-Language`, by quality), `en` when unknown. */
export function languageOf(headers: Headers): Language {
  const tags = (headers.get('accept-language') ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), index };
    })
    .filter((x) => x.tag !== '' && x.tag !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((x) => x.tag);
  return resolveLanguage(tags);
}

type Message = { subject: string; text: string; html: string };

/** The mail for a one-time code, in the user's language. The code is digits only: nothing to escape. */
export function loginMail(otp: string, language: Language): Message {
  const copy = {
    'zh-Hans': {
      subject: `Here & Then 验证码：${otp}`,
      lead: '你的 Here & Then 验证码是',
      note: `${MINUTES} 分钟内有效。如果不是你本人操作，请忽略这封邮件。`,
    },
    en: {
      subject: `Your Here & Then code: ${otp}`,
      lead: 'Your Here & Then verification code is',
      note: `It is valid for ${MINUTES} minutes. If this was not you, ignore this email.`,
    },
    ja: {
      subject: `Here & Then 認証コード：${otp}`,
      lead: 'Here & Then の認証コードは',
      note: `有効期限は ${MINUTES} 分です。心当たりがない場合は、このメールを無視してください。`,
    },
  }[language];
  return {
    subject: copy.subject,
    text: `${copy.lead}\n\n${otp}\n\n${copy.note}\n`,
    html:
      `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#131714">` +
      `<p style="margin:0 0 12px">${copy.lead}</p>` +
      `<p style="margin:0 0 16px;font-size:32px;letter-spacing:6px;font-weight:700;font-family:ui-monospace,Menlo,monospace">${otp}</p>` +
      `<p style="margin:0;color:#5B635E;font-size:13px">${copy.note}</p></div>`,
  };
}

/**
 * Emails a sign-in / sign-up code through Resend's HTTP API. Rejects when the mail was not
 * accepted. With `ENVIRONMENT = dev` and no `RESEND_API_KEY` the code is logged instead (read it
 * in the `wrangler dev` console). Anywhere else a missing key is an error: a code is never
 * logged or returned outside dev.
 */
export async function sendLoginCode(
  env: MailEnv,
  args: { to: string; otp: string; language: Language },
): Promise<void> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    if (env.ENVIRONMENT === 'dev') {
      console.log(`[auth] dev mail to ${args.to}: sign-in code ${args.otp}`);
      return;
    }
    throw new Error('RESEND_API_KEY is not configured');
  }
  const from = env.MAIL_FROM?.trim();
  if (!from) throw new Error('MAIL_FROM is not configured');

  const message = loginMail(args.otp, args.language);
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [args.to], ...message }),
  });
  if (!response.ok) {
    // The body names the problem (unverified domain, bad key); it never contains the code.
    const detail = await response.text().catch(() => '');
    throw new Error(`Resend answered ${response.status}: ${detail.slice(0, 300)}`);
  }
}
