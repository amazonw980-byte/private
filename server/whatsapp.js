/**
 * WhatsApp Cloud API helpers (Meta).
 * When credentials are missing or OTP_DEV_MODE is on, we skip the live send.
 */

const TOKEN = () => process.env.WHATSAPP_TOKEN || '';
const PHONE_ID = () => process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const VERSION = () => process.env.WHATSAPP_API_VERSION || 'v21.0';
const TEMPLATE = () => process.env.WHATSAPP_OTP_TEMPLATE || '';

export function whatsappConfigured() {
  return Boolean(TOKEN() && PHONE_ID());
}

function toE164Digits(phone) {
  let p = String(phone || '').replace(/\D/g, '');
  if (p.length === 10) p = '91' + p; // default India
  return p;
}

export async function sendWhatsAppOtp(phone, code) {
  if (!whatsappConfigured()) {
    console.log(`\n  [DEV] WhatsApp OTP for ${phone}: ${code}\n`);
    return { ok: true, mode: 'dev' };
  }

  const to = toE164Digits(phone);
  const url = `https://graph.facebook.com/${VERSION()}/${PHONE_ID()}/messages`;
  const template = TEMPLATE();

  const body = template
    ? {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: template,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: code }],
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: code }],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: {
          preview_url: false,
          body: `IndusCadre verification code: ${code}. Valid for 5 minutes. Do not share this code.`,
        },
      };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error('[whatsapp] send failed:', errText);
    throw new Error('Could not send WhatsApp message.');
  }
  return { ok: true, mode: 'live' };
}

export async function sendWhatsAppText(phone, text) {
  if (!whatsappConfigured()) {
    console.log(`\n  [DEV] WhatsApp message to ${phone}:\n${text}\n`);
    return { ok: true, mode: 'dev' };
  }

  const to = toE164Digits(phone);
  const url = `https://graph.facebook.com/${VERSION()}/${PHONE_ID()}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { preview_url: false, body: text.slice(0, 4000) },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    console.error('[whatsapp] text failed:', errText);
    throw new Error('Could not send WhatsApp report.');
  }
  return { ok: true, mode: 'live' };
}
