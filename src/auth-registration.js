const REGISTRATION_INBOXES = [
  { domains: ['163.com'], name: '163', url: 'https://mail.163.com/' },
  { domains: ['126.com'], name: '126', url: 'https://mail.126.com/' },
  { domains: ['yeah.net'], name: 'Yeah', url: 'https://www.yeah.net/' },
  { domains: ['qq.com'], name: 'QQ', url: 'https://mail.qq.com/' },
  { domains: ['foxmail.com'], name: 'Foxmail', url: 'https://mail.qq.com/' },
  { domains: ['gmail.com', 'googlemail.com'], name: 'Gmail', url: 'https://mail.google.com/' },
  { domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'], name: 'Outlook', url: 'https://outlook.live.com/mail/' },
  { domains: ['icloud.com', 'me.com', 'mac.com'], name: 'iCloud', url: 'https://www.icloud.com/mail/' },
  { domains: ['yahoo.com'], name: 'Yahoo', url: 'https://mail.yahoo.com/' },
];

export function getRegistrationInbox(email) {
  if (typeof email !== 'string') return null;
  // Check ASCII before lowercasing so Unicode lookalikes cannot match an allowed domain.
  const match = /^([a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64})@([a-z0-9.-]+)$/i.exec(email.trim());
  if (!match || /^\.|\.\.|\.$/.test(match[1])) return null;

  const domain = match[2].toLowerCase();
  const inbox = REGISTRATION_INBOXES.find(({ domains }) => domains.includes(domain));
  return inbox ? { name: inbox.name, url: inbox.url } : null;
}

export function isEmailVerificationEnabled(settings) {
  return settings?.email_verify_enabled !== false;
}

export function isEmailVerificationRequiredError(error) {
  const message = String(error?.message || '');
  return /email verification is required/i.test(message) || /邮箱验证.*(?:必需|需要)/.test(message);
}

export function hasValidRegistrationVerification({ emailVerificationEnabled, email, verificationEmail, verificationCode }) {
  if (!emailVerificationEnabled) return true;
  return verificationEmail === email.trim().toLowerCase() && /^\d{6}$/.test(verificationCode.trim());
}

export function getRegistrationVerificationPayload({ emailVerificationEnabled, turnstileToken, verificationCode }) {
  return emailVerificationEnabled
    ? { turnstileToken: '', verificationCode }
    : { turnstileToken, verificationCode: '' };
}
