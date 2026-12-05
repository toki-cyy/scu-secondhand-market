const crypto = require('node:crypto');
const { hashPassword } = require('./security');

const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const RESET_CODE_TTL_MS = 10 * 60 * 1000;
const REQUEST_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const CAPTCHA_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function resetError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeChannel(channel) {
  const value = String(channel || '').toLowerCase();
  if (!['email', 'phone'].includes(value)) {
    throw resetError('请选择邮箱或手机号验证方式');
  }
  return value;
}

function normalizeContact(channel, value) {
  const contact = String(value || '').trim();
  if (channel === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || contact.length > 120) {
      throw resetError('请输入有效邮箱');
    }
    return contact.toLowerCase();
  }
  const phone = contact.replace(/[\s-]/g, '');
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    throw resetError('请输入有效的 11 位手机号');
  }
  return phone;
}

function contactsEqual(channel, left, right) {
  if (channel === 'email') {
    return String(left || '').toLowerCase() === String(right || '').toLowerCase();
  }
  return String(left || '').replace(/[\s-]/g, '') === String(right || '').replace(/[\s-]/g, '');
}

function maskContact(channel, contact) {
  if (channel === 'email') {
    const [name, domain] = String(contact).split('@');
    return `${name.slice(0, 1)}***@${domain}`;
  }
  return `${String(contact).slice(0, 3)}****${String(contact).slice(-4)}`;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function captchaSvg(code) {
  const colors = ['#7f1025', '#a6192e', '#4d0712', '#9c2439'];
  const characters = code.split('').map((character, index) => {
    const x = 28 + index * 29;
    const y = 44 + (index % 2 === 0 ? -3 : 4);
    const rotate = (index % 2 === 0 ? -1 : 1) * (8 + index * 2);
    return `<text x="${x}" y="${y}" fill="${colors[index % colors.length]}" ` +
      `font-family="Arial, sans-serif" font-size="30" font-weight="700" ` +
      `transform="rotate(${rotate} ${x} ${y})">${character}</text>`;
  }).join('');
  const lines = Array.from({ length: 6 }, (_, index) => {
    const y1 = 8 + index * 8;
    const y2 = 62 - index * 5;
    return `<path d="M0 ${y1} L180 ${y2}" stroke="${colors[index % colors.length]}" ` +
      `stroke-width="1" opacity="0.22"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="70" viewBox="0 0 180 70">` +
    `<rect width="180" height="70" rx="12" fill="#fbf4f5"/>` +
    `${lines}${characters}` +
    `<circle cx="16" cy="52" r="2" fill="#a6192e" opacity="0.25"/>` +
    `<circle cx="164" cy="17" r="3" fill="#a6192e" opacity="0.2"/>` +
    `</svg>`;
}

class PasswordResetService {
  constructor(store, options = {}) {
    this.store = store;
    this.secret = options.secret || process.env.RESET_SECRET || crypto.randomBytes(32).toString('hex');
    this.mode = options.mode || process.env.PASSWORD_RESET_MODE || 'console';
    this.webhookUrl = options.webhookUrl ?? process.env.RESET_DELIVERY_WEBHOOK_URL ?? '';
    this.webhookKey = options.webhookKey ?? process.env.RESET_DELIVERY_API_KEY ?? '';
    this.allowDemoCode = options.allowDemoCode ??
      (this.mode === 'console' &&
        process.env.ALLOW_DEV_RESET_CODE !== 'false' &&
        (process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEV_RESET_CODE === 'true'));
  }

  sign(value) {
    return crypto.createHmac('sha256', this.secret).update(String(value)).digest('hex');
  }

  createCaptcha(options = {}) {
    const challengeId = crypto.randomBytes(24).toString('base64url');
    const answer = Array.from({ length: 5 }, () => CAPTCHA_CHARS[crypto.randomInt(CAPTCHA_CHARS.length)]).join('');
    const expiresAt = new Date(Date.now() + CAPTCHA_TTL_MS).toISOString();
    this.store.createCaptchaChallenge(this.sign(challengeId), this.sign(answer), expiresAt);
    return {
      challengeId,
      image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(captchaSvg(answer))}`,
      expiresIn: Math.floor(CAPTCHA_TTL_MS / 1000),
      ...(options.revealAnswer ? { answer } : {})
    };
  }

  verifyCaptcha(challengeId, answer) {
    const record = this.store.getCaptchaChallenge(this.sign(String(challengeId || '')));
    if (!record || record.usedAt || record.attempts >= MAX_ATTEMPTS) {
      throw resetError('人机验证已失效，请刷新后重试');
    }
    if (record.expiresAt <= new Date().toISOString()) {
      throw resetError('人机验证已过期，请刷新后重试');
    }
    if (!safeEqual(record.answerHash, this.sign(String(answer || '').trim().toUpperCase()))) {
      this.store.incrementCaptchaAttempts(record.id);
      throw resetError('人机验证答案不正确');
    }
    this.store.markCaptchaUsed(record.id);
  }

  getUserAndContact(studentId, channel, contact) {
    const user = this.store.getUserByStudentId(String(studentId || '').trim());
    if (!user) {
      throw resetError('学号或验证信息不匹配');
    }
    const normalized = normalizeContact(channel, contact);
    const stored = channel === 'email' ? user.email : user.phone;
    if (!stored || !contactsEqual(channel, stored, normalized)) {
      throw resetError('学号或验证信息不匹配');
    }
    return { user, contact: normalized };
  }

  async request({ studentId, channel, contact, captchaId, captchaAnswer }) {
    this.verifyCaptcha(captchaId, captchaAnswer);
    const normalizedChannel = normalizeChannel(channel);
    const { user, contact: normalizedContact } = this.getUserAndContact(studentId, normalizedChannel, contact);

    const latest = this.store.getLatestPasswordResetCode(user.id, normalizedChannel, normalizedContact);
    if (latest && Date.now() - new Date(latest.createdAt).getTime() < REQUEST_COOLDOWN_MS) {
      throw resetError('验证码发送过于频繁，请 60 秒后再试', 429);
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS).toISOString();
    const codeHash = this.sign(`${user.id}:${normalizedChannel}:${normalizedContact}:${code}`);
    this.store.deletePasswordResetCodes(user.id);
    this.store.createPasswordResetCode(user.id, normalizedChannel, normalizedContact, codeHash, expiresAt);

    await this.deliver({
      user,
      channel: normalizedChannel,
      contact: normalizedContact,
      code,
      expiresInMinutes: RESET_CODE_TTL_MS / 60000
    });

    return {
      maskedContact: maskContact(normalizedChannel, normalizedContact),
      expiresInMinutes: RESET_CODE_TTL_MS / 60000,
      ...(this.allowDemoCode ? { demoCode: code } : {})
    };
  }

  async deliver({ user, channel, contact, code, expiresInMinutes }) {
    if (this.mode === 'webhook') {
      if (!this.webhookUrl) {
        throw resetError('验证码发送服务尚未配置', 503);
      }
      let url;
      try {
        url = new URL(this.webhookUrl);
      } catch {
        throw resetError('验证码发送服务地址无效', 503);
      }
      if (url.protocol !== 'https:') {
        throw resetError('验证码发送服务必须使用 HTTPS', 503);
      }
      const headers = { 'Content-Type': 'application/json' };
      if (this.webhookKey) headers.Authorization = `Bearer ${this.webhookKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          purpose: 'password_reset',
          studentId: user.studentId,
          channel,
          contact,
          code,
          expiresInMinutes
        })
      });
      if (!response.ok) {
        throw resetError('验证码发送失败，请稍后重试', 502);
      }
      return;
    }

    if (this.mode !== 'console') {
      throw resetError('未知的验证码发送模式', 500);
    }
    console.log(`[password-reset] ${channel} ${maskContact(channel, contact)} code=${code} expires=${expiresInMinutes}m`);
  }

  confirm({ studentId, channel, contact, code, newPassword }) {
    const normalizedChannel = normalizeChannel(channel);
    const password = String(newPassword || '');
    if (password.length < 8 || password.length > 72) {
      throw resetError('新密码长度需为 8～72 位');
    }
    const { user, contact: normalizedContact } = this.getUserAndContact(studentId, normalizedChannel, contact);
    const record = this.store.getLatestPasswordResetCode(user.id, normalizedChannel, normalizedContact);
    if (!record || record.usedAt || record.attempts >= MAX_ATTEMPTS) {
      throw resetError('验证码无效或已失效，请重新获取');
    }
    if (record.expiresAt <= new Date().toISOString()) {
      throw resetError('验证码已过期，请重新获取');
    }
    const expected = this.sign(`${user.id}:${normalizedChannel}:${normalizedContact}:${String(code || '').trim()}`);
    if (!safeEqual(record.codeHash, expected)) {
      this.store.incrementPasswordResetAttempts(record.id);
      throw resetError('验证码不正确');
    }

    this.store.updateUserPassword(user.id, hashPassword(password));
    this.store.deleteAuthSessionsForUser(user.id);
    this.store.markPasswordResetUsed(record.id);
    this.store.deletePasswordResetCodes(user.id);
    return { studentId: user.studentId };
  }
}

module.exports = { PasswordResetService };
