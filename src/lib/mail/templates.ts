/**
 * Email templates. Dark header band carries the wordmark (transparent PNG on black is safe).
 * Green (#3DDC97) is the only accent.
 */

export interface Branding {
  senderName: string;
  /** cid of the header logo image */
  logoCid: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `personalLink` adds the "do not forward" warning; only emails carrying a personal link get it. */
function layout(b: Branding, inner: string, preheader: string, opts: { personalLink?: boolean } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><title>${esc(preheader)}</title></head>
<body style="margin:0;padding:0;background:#000000;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#FFFFFF;">
<span style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#000000;">
<tr><td align="center" style="padding:24px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="background:#000000;padding:8px 0 20px 0;">
      <img src="cid:${b.logoCid}" alt="${esc(b.senderName)}" height="40" style="display:block;height:40px;width:auto;border:0;">
    </td></tr>
    <tr><td style="background:#0B0B0B;border:1px solid #262626;border-radius:20px;padding:28px 24px;">
      ${inner}
    </td></tr>
    <tr><td style="padding:20px 4px;color:#9A9A9A;font-size:12px;line-height:18px;">
      Sent via Xeal on behalf of ${esc(b.senderName)}. Xeal the deal.${opts.personalLink ? "<br>\n      Do not forward this email: its link is personal to you." : ""}
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

const FORWARD_WARNING_TEXT = "\n\nDo not forward this email: its link is personal to you.";

function button(href: string, label: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px 0;"><tr>
<td style="background:#3DDC97;border-radius:12px;">
<a href="${esc(href)}" style="display:inline-block;padding:14px 22px;color:#0B0B0B;font-weight:600;font-size:15px;text-decoration:none;">${esc(label)}</a>
</td></tr></table>`;
}

const p = (t: string) => `<p style="margin:0 0 12px 0;font-size:15px;line-height:22px;color:#FFFFFF;">${t}</p>`;
const muted = (t: string) => `<p style="margin:0 0 12px 0;font-size:13px;line-height:20px;color:#9A9A9A;">${t}</p>`;
const h = (t: string) => `<h1 style="margin:0 0 16px 0;font-size:20px;line-height:28px;font-weight:600;color:#FFFFFF;">${t}</h1>`;
const quote = (t: string, color = "#3DDC97") =>
  `<div style="margin:16px 0;padding:12px 16px;border-left:3px solid ${color};background:#141414;border-radius:12px;color:#FFFFFF;font-size:14px;line-height:21px;">${esc(t).replace(/\n/g, "<br>")}</div>`;

export interface Rendered {
  subject: string;
  html: string;
  text: string;
}

export function signRequestEmail(b: Branding, a: {
  recipientName: string;
  senderName: string;
  title: string;
  message?: string | null;
  url: string;
  role: "SIGNER" | "APPROVER";
  expiresAt?: Date | null;
  reminder?: boolean;
}): Rendered {
  const verb = a.role === "APPROVER" ? "approve" : "sign";
  const subject = `${a.reminder ? "Reminder: " : ""}${a.senderName} sent you "${a.title}" to ${verb}`;
  const exp = a.expiresAt ? `This request expires on ${a.expiresAt.toUTCString()}.` : "";
  const inner =
    h(`${esc(a.senderName)} needs you to ${verb} a document`) +
    p(`Hi ${esc(a.recipientName)},`) +
    p(`Please review and ${verb} <strong>${esc(a.title)}</strong>.`) +
    (a.message ? quote(a.message) : "") +
    button(a.url, a.role === "APPROVER" ? "Review document" : "Review and sign") +
    muted(`You will confirm your identity with a one-time code sent to this email address. ${exp}`);
  const text = `${a.senderName} needs you to ${verb} "${a.title}".\n\n${a.message ? a.message + "\n\n" : ""}Open: ${a.url}\n\n${exp}${FORWARD_WARNING_TEXT}`;
  return { subject, html: layout(b, inner, subject, { personalLink: true }), text };
}

export function otpEmail(b: Branding, a: { recipientName: string; code: string; title: string }): Rendered {
  const subject = `Your Xeal verification code: ${a.code}`;
  const inner =
    h("Your verification code") +
    p(`Hi ${esc(a.recipientName)}, use this code to open <strong>${esc(a.title)}</strong>:`) +
    `<div style="margin:16px 0;padding:16px;background:#141414;border:1px solid #262626;border-radius:12px;font-size:32px;letter-spacing:8px;font-weight:700;color:#3DDC97;text-align:center;">${esc(a.code)}</div>` +
    muted("The code expires in 10 minutes. If you did not request it, ignore this email.");
  return { subject, html: layout(b, inner, subject), text: `Your Xeal verification code is ${a.code}. It expires in 10 minutes.` };
}

/** Completion notice. Either the sealed PDF is attached, or (when too large) a personal download link is included. */
export function completedEmail(b: Branding, a: { name: string; title: string; appUrl?: string; downloadUrl?: string; attached: boolean; sizeMb?: number }): Rendered {
  const subject = `Completed: "${a.title}"`;
  const body = a.attached
    ? "The final, digitally sealed PDF with its Certificate of Completion is attached."
    : `The sealed PDF (${a.sizeMb?.toFixed(1)} MB) is too large to attach. Download it with the button below.`;
  const inner =
    h("All parties have signed") +
    p(`Hi ${esc(a.name)},`) +
    p(`<strong>${esc(a.title)}</strong> is complete. ${body}`) +
    (a.downloadUrl ? button(a.downloadUrl, "Download signed PDF") : "") +
    (a.appUrl ? button(a.appUrl, "Open in Xeal") : "") +
    muted("Anyone can check the sealed PDF at the Xeal verify page.");
  const text = `"${a.title}" is complete. ${body}${a.downloadUrl ? `\nDownload: ${a.downloadUrl}` : ""}${a.appUrl ? `\n${a.appUrl}` : ""}${a.downloadUrl ? FORWARD_WARNING_TEXT : ""}`;
  return { subject, html: layout(b, inner, subject, { personalLink: Boolean(a.downloadUrl) }), text };
}

export function ccEmail(b: Branding, a: { name: string; senderName: string; title: string }): Rendered {
  const subject = `${a.senderName} copied you on "${a.title}"`;
  const inner =
    h("You have been copied") +
    p(`Hi ${esc(a.name)}, ${esc(a.senderName)} added you as a copy recipient on <strong>${esc(a.title)}</strong>.`) +
    muted("You will receive the final sealed PDF when everyone has signed.");
  return { subject, html: layout(b, inner, subject), text: `${a.senderName} copied you on "${a.title}". You will receive the final PDF when complete.` };
}

export function declinedEmail(b: Branding, a: { name: string; title: string; who: string; reason: string; url?: string; toSender: boolean }): Rendered {
  const subject = `Declined: "${a.title}"`;
  const inner =
    h(a.toSender ? "A recipient declined" : "This document will not be completed") +
    p(`Hi ${esc(a.name)},`) +
    p(`${esc(a.who)} declined to sign <strong>${esc(a.title)}</strong>.${a.toSender ? "" : " No further action is needed from you."}`) +
    (a.toSender ? quote(a.reason, "#F87171") : "") +
    (a.url ? button(a.url, "Open in Xeal") : "");
  return {
    subject,
    html: layout(b, inner, subject),
    text: a.toSender ? `${a.who} declined "${a.title}": ${a.reason}` : `${a.who} declined "${a.title}". No further action is needed.`,
  };
}

export function voidedEmail(b: Branding, a: { name: string; title: string; reason: string }): Rendered {
  const subject = `Voided: "${a.title}"`;
  const inner =
    h("This request was voided") +
    p(`Hi ${esc(a.name)}, the sender voided <strong>${esc(a.title)}</strong>. No further action is needed.`) +
    muted(`Reason: ${esc(a.reason)}`);
  return { subject, html: layout(b, inner, subject), text: `"${a.title}" was voided. Reason: ${a.reason}` };
}

export function expiredEmail(b: Branding, a: { name: string; title: string; toSender: boolean; url?: string }): Rendered {
  const subject = `Expired: "${a.title}"`;
  const inner =
    h(a.toSender ? "Your envelope expired" : "This signing request expired") +
    p(`Hi ${esc(a.name)},`) +
    p(a.toSender ? `<strong>${esc(a.title)}</strong> expired before everyone signed.` : `The request to sign <strong>${esc(a.title)}</strong> has expired. No further action is needed unless the sender contacts you.`) +
    (a.url ? button(a.url, "Open in Xeal") : "");
  return { subject, html: layout(b, inner, subject), text: a.toSender ? `"${a.title}" expired before everyone signed.` : `The request to sign "${a.title}" has expired.` };
}

export function senderUpdateEmail(b: Branding, a: { name: string; title: string; line: string; url: string; detail?: string }): Rendered {
  const subject = `${a.line}: "${a.title}"`;
  const inner = h(esc(a.line)) + p(`Envelope: <strong>${esc(a.title)}</strong>`) + (a.detail ? quote(a.detail) : "") + button(a.url, "Open in Xeal");
  return { subject, html: layout(b, inner, subject), text: `${a.line}\n${a.detail ? a.detail + "\n" : ""}${a.url}` };
}

export function inviteEmail(b: Branding, a: { orgName: string; inviter: string; url: string; expiresAt: Date }): Rendered {
  const subject = `${a.inviter} invited you to ${a.orgName} on Xeal`;
  const inner =
    h(`Join ${esc(a.orgName)} on Xeal`) +
    p(`${esc(a.inviter)} invited you to their organization.`) +
    button(a.url, "Accept invitation") +
    muted(`This invitation expires on ${a.expiresAt.toUTCString()}.`);
  return { subject, html: layout(b, inner, subject, { personalLink: true }), text: `${a.inviter} invited you to ${a.orgName} on Xeal: ${a.url}${FORWARD_WARNING_TEXT}` };
}

export function verifyEmail(b: Branding, a: { name: string; url: string }): Rendered {
  const subject = "Confirm your email for Xeal";
  const inner = h("Confirm your email") + p(`Hi ${esc(a.name)}, confirm this address to start sending documents.`) + button(a.url, "Confirm email") + muted("If you did not create a Xeal account, ignore this email.");
  return { subject, html: layout(b, inner, subject, { personalLink: true }), text: `Confirm your email for Xeal: ${a.url}${FORWARD_WARNING_TEXT}` };
}

export function passwordResetEmail(b: Branding, a: { url: string }): Rendered {
  const subject = "Reset your Xeal password";
  const inner = h("Reset your password") + button(a.url, "Reset password") + muted("If you did not request this, ignore this email.");
  return { subject, html: layout(b, inner, subject, { personalLink: true }), text: `Reset your Xeal password: ${a.url}${FORWARD_WARNING_TEXT}` };
}

export function testEmail(b: Branding, a: { requestedBy: string }): Rendered {
  const subject = "Xeal test email";
  const inner = h("Your email settings work") + p(`This test was sent from Xeal by ${esc(a.requestedBy)}.`);
  return { subject, html: layout(b, inner, subject), text: `Xeal test email, sent by ${a.requestedBy}.` };
}
