import type { EmailMessage, Env } from './types.ts';

const WAZOBIA_SEND_URL = 'https://app.wazobiamail.com/api/v1/sending/messages';
export const VERIFICATION_FROM = 'no-reply@qqbaby.dpdns.org';

export class MailDeliveryError extends Error {}

export async function sendVerificationEmail(env: Env, email: string, code: string): Promise<void> {
  const message: EmailMessage = {
    to: email,
    from: VERIFICATION_FROM,
    subject: '学习农场邮箱验证码',
    textBody: `你的学习农场验证码是 ${code}。\n\n验证码 10 分钟内有效，只能使用一次。如果不是你本人操作，请忽略这封邮件。`,
  };

  if (env.mailSender) {
    await env.mailSender(message);
    return;
  }
  if (!env.WAZOBIA_API_KEY) throw new MailDeliveryError('邮箱验证服务未配置。');

  let response: Response;
  try {
    response = await fetch(WAZOBIA_SEND_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': env.WAZOBIA_API_KEY,
      },
      body: JSON.stringify({
        to: [email],
        content: {
          from: message.from,
          subject: message.subject,
          textBody: message.textBody,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error('Verification email request failed', error instanceof Error ? error.name : 'unknown');
    throw new MailDeliveryError('邮件发送失败，请稍后重试或改用验证器。');
  }

  if (!response.ok) {
    console.error('Verification email provider rejected request', response.status);
    throw new MailDeliveryError('邮件发送失败，请稍后重试或改用验证器。');
  }
}
