const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store, CAMPUSES, CATEGORIES } = require('./backend/database');
const { AiService } = require('./backend/ai');
const { WeatherService } = require('./backend/weather');
const {
  createSessionToken,
  hashPassword,
  hashToken,
  parseCookies,
  serializeCookie,
  verifyPassword
} = require('./backend/security');
const { SimilarityService } = require('./backend/similarity');
const { PasswordResetService } = require('./backend/password-reset');

const ROOT_DIR = __dirname;
const SESSION_COOKIE = 'scu_market_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm'
};

// 上传白名单：只收图片和音频，扩展名由 MIME 反查，不信任用户文件名
const UPLOAD_RULES = {
  image: {
    maxBytes: 3 * 1024 * 1024,
    types: {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif'
    }
  },
  audio: {
    maxBytes: 4 * 1024 * 1024,
    types: {
      'audio/webm': '.webm',
      'audio/mp4': '.m4a',
      'audio/mpeg': '.mp3',
      'audio/wav': '.wav',
      'audio/ogg': '.ogg'
    }
  }
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function apiError(res, statusCode, message, details) {
  sendJson(res, statusCode, { ok: false, error: message, details });
}

function safeText(value, maxLength = 500) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function numberValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function isValidStudentId(value) {
  return /^\d{13}$/.test(String(value || ''));
}

function isValidName(value) {
  const text = String(value || '').trim();
  return text.length >= 2 && text.length <= 30;
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120 ? email : '';
}

function normalizePhone(value) {
  const phone = String(value || '').replace(/[\s-]/g, '');
  return /^1[3-9]\d{9}$/.test(phone) ? phone : '';
}

/**
 * 日期控件传来的是 HTML5 datetime-local 格式：2026-12-05T18:30
 * 统一存成 "2026-12-05 18:30"，既好排序也好直接展示。
 * 返回 '' 表示没填；返回 null 表示格式非法。
 */
function normalizeDeadline(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const matched = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/);
  if (!matched) return null;
  const [, year, month, day, hour, minute] = matched.map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year || date.getMonth() !== month - 1
    || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute
  ) {
    return null;
  }
  return `${matched[1]}-${matched[2]}-${matched[3]} ${matched[4]}:${matched[5]}`;
}

async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('请求内容过大');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('请求内容不是有效 JSON');
    error.statusCode = 400;
    throw error;
  }
}

/**
 * 原生 HTML 表单（<form method="post">）提交时，浏览器发来的
 * Content-Type 是 application/x-www-form-urlencoded，
 * 报文体长这样：name=%E6%95%B0%E6%8D%AE%E7%BB%93%E6%9E%84&budget=30
 * 这里用 URLSearchParams 解码成普通对象，和 readJson 的产物同形，
 * 后面的业务校验代码就能原样复用。
 */
async function readForm(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('表单内容过大');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  const params = new URLSearchParams(raw);
  const body = {};
  for (const [key, value] of params) body[key] = value;
  return body;
}

/**
 * 表单提交不能返回 JSON（浏览器会直接把 JSON 显示成一页白字），
 * 必须回 303 See Other + Location，浏览器才会自动跳到目标页面。
 * 303 的含义是「去用 GET 拿那个地址」，所以刷新页面不会重复提交。
 */
function redirect(res, location, statusCode = 303) {
  res.writeHead(statusCode, {
    Location: location,
    'Content-Length': 0,
    'Cache-Control': 'no-store'
  });
  res.end();
}

function redirectWith(res, pathname, params = {}) {
  const search = new URLSearchParams();
  Object.keys(params).forEach((key) => {
    if (params[key] !== undefined && params[key] !== '') search.set(key, params[key]);
  });
  const query = search.toString();
  redirect(res, query ? `${pathname}?${query}` : pathname);
}

function requestToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return parseCookies(req.headers.cookie || '')[SESSION_COOKIE] || '';
}

function authUser(req, store) {
  const token = requestToken(req);
  if (!token) return null;
  return store.getAuthSession(hashToken(token)) || null;
}

function cookieHeader(req, token, clear = false) {
  const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  return serializeCookie(SESSION_COOKIE, clear ? '' : token, {
    maxAge: clear ? 0 : SESSION_SECONDS,
    httpOnly: true,
    sameSite: 'Lax',
    secure
  });
}

function validateOrigin(req) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    studentId: user.studentId,
    name: user.name,
    role: user.role,
    campus: user.campus,
    major: user.major
  };
}

function requireAuth(req, res, store) {
  const user = authUser(req, store);
  if (!user) {
    apiError(res, 401, '请先使用 13 位学号登录');
    return null;
  }
  return user;
}

function requireAdmin(req, res, store) {
  const user = requireAuth(req, res, store);
  if (!user) return null;
  if (user.role !== 'admin') {
    apiError(res, 403, '该操作仅限管理员');
    return null;
  }
  return user;
}

async function serveStatic(req, res, rootDir, uploadDir) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    apiError(res, 405, '不支持该请求方法');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    apiError(res, 400, '无效路径');
    return;
  }
  if (pathname === '/') pathname = '/login.html';

  const normalized = path.normalize(pathname).replace(/^([/\\])+/, '');
  const isPublicRootHtml = /^[a-zA-Z0-9_-]+\.html$/.test(normalized);
  const isPublicAsset = /^(css|js|images)[/\\][a-zA-Z0-9_.-]+$/.test(normalized);
  // 上传目录单独放行，且不允许子目录（防止 ../ 穿越）
  const isUpload = /^uploads[/\\][a-zA-Z0-9_.-]+$/.test(normalized);
  if (!isPublicRootHtml && !isPublicAsset && !isUpload) {
    apiError(res, 404, '页面不存在');
    return;
  }

  const baseDir = isUpload ? uploadDir : rootDir;
  const filePath = path.resolve(baseDir, normalized.replace(/^uploads[/\\]/, ''));
  if (!filePath.startsWith(`${baseDir}${path.sep}`)) {
    apiError(res, 403, '禁止访问');
    return;
  }

  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    const ext = path.extname(filePath).toLowerCase();
    const isStaticText = ['.html', '.js', '.css'].includes(ext);
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      // 教学项目会频繁改代码：HTML/JS/CSS 一律 no-cache（每次都带 ETag 回源），
      // 避免"改了没生效 / 新 HTML 配旧 JS"这类最难查的问题；图片和上传文件才长缓存。
      'Cache-Control': isStaticText ? 'no-cache' : 'public, max-age=86400',
      'ETag': `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  } catch {
    apiError(res, 404, '页面不存在');
  }
}

function createApp(options = {}) {
  const rootDir = options.rootDir || ROOT_DIR;
  const store = options.store || new Store(rootDir);
  const similarity = options.similarity || new SimilarityService(store);
  const passwordReset = options.passwordReset || new PasswordResetService(store);
  const ai = options.ai || new AiService();
  const weather = options.weather || new WeatherService();

  const handler = async (req, res) => {
    if (req.url.startsWith('/api/') && !validateOrigin(req)) {
      apiError(res, 403, '请求来源校验失败');
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: '校园二手集市',
          time: new Date().toISOString(),
          similarity: similarity.status,
          ai: ai.status,
          weather: weather.status
        });
        return;
      }

      /**
       * 外部 API 代理：GET /api/weather
       * 浏览器 → 本地 3000 端口 → Open-Meteo（公网 HTTPS）→ 原路返回
       * 失败时仍返回 200 + ok:false，前端据此静默降级，不弹错误打扰用户。
       */
      if (req.method === 'GET' && pathname === '/api/weather') {
        const result = await weather.current();
        sendJson(res, 200, result, {
          'Cache-Control': 'public, max-age=300'
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/auth/captcha') {
        sendJson(res, 200, { ok: true, ...passwordReset.createCaptcha() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/password-reset/request') {
        const body = await readJson(req);
        const result = await passwordReset.request({
          studentId: safeText(body.studentId, 13),
          channel: safeText(body.channel, 10),
          contact: safeText(body.contact, 120),
          captchaId: safeText(body.captchaId, 200),
          captchaAnswer: safeText(body.captchaAnswer, 10)
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/password-reset/confirm') {
        const body = await readJson(req);
        const result = passwordReset.confirm({
          studentId: safeText(body.studentId, 13),
          channel: safeText(body.channel, 10),
          contact: safeText(body.contact, 120),
          code: safeText(body.code, 10),
          newPassword: String(body.newPassword || '')
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/bootstrap') {
        const user = authUser(req, store);
        sendJson(res, 200, {
          ok: true,
          ...store.getBootstrap(user),
          similarity: similarity.status,
          ai: ai.status
        });
        return;
      }

      /**
       * 商品详情：GET /api/goods/:id
       * 详情页只拉这一条，链接可以直接发给别人（/goods.html?id=36）。
       * 待审核件只有发布者本人和管理员能打开，其他人一律 404，避免审核中的东西被外链。
       */
      const goodsDetail = pathname.match(/^\/api\/goods\/(\d+)$/);
      if (req.method === 'GET' && goodsDetail) {
        const user = authUser(req, store);
        const goods = store.getGoodsById(Number(goodsDetail[1]));
        if (!goods) {
          apiError(res, 404, '商品不存在或已被删除');
          return;
        }
        const isOwner = user && goods.userId === user.id;
        const isAdmin = user && user.role === 'admin';
        if (goods.status === '待审核' && !isOwner && !isAdmin) {
          apiError(res, 404, '商品不存在或已被删除');
          return;
        }
        sendJson(res, 200, {
          ok: true,
          goods,
          // 同卖家其他在售件：详情页下方「TA 的其他闲置」，给买家多一个成交入口
          others: store.getSaleGoods()
            .filter((item) => item.userId === goods.userId && item.id !== goods.id)
            .slice(0, 3)
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJson(req);
        const studentId = safeText(body.studentId, 13);
        const password = String(body.password || '');
        const name = safeText(body.name, 30);
        const campus = safeText(body.campus, 10);
        const major = safeText(body.major, 40);
        const email = normalizeEmail(body.email);
        const phone = normalizePhone(body.phone);
        if (!isValidStudentId(studentId)) {
          apiError(res, 400, '学号必须为四川大学 13 位数字格式');
          return;
        }
        if (password.length < 8 || password.length > 72) {
          apiError(res, 400, '密码长度需为 8～72 位');
          return;
        }
        if (!isValidName(name)) {
          apiError(res, 400, '请填写 2～30 个字符的姓名或昵称');
          return;
        }
        if (!email && !phone) {
          apiError(res, 400, '请至少填写用于找回密码的邮箱或手机号');
          return;
        }
        if (body.email && !email) {
          apiError(res, 400, '邮箱格式不正确');
          return;
        }
        if (body.phone && !phone) {
          apiError(res, 400, '手机号格式不正确');
          return;
        }
        if (campus && !CAMPUSES.includes(campus)) {
          apiError(res, 400, '校区必须为江安、望江、华西或眉山');
          return;
        }
        if (store.getUserByStudentId(studentId)) {
          apiError(res, 409, '该学号已注册，请直接登录');
          return;
        }
        const user = store.createUser({
          studentId,
          passwordHash: hashPassword(password),
          name,
          campus: campus || '江安',
          major,
          email,
          phone,
          role: 'student'
        });
        const { token, tokenHash } = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
        store.createAuthSession(tokenHash, user.id, expiresAt);
        sendJson(res, 201, { ok: true, user: publicUser(user) }, {
          'Set-Cookie': cookieHeader(req, token)
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJson(req);
        const studentId = safeText(body.studentId, 13);
        const password = String(body.password || '');
        if (!isValidStudentId(studentId)) {
          apiError(res, 400, '学号必须为四川大学 13 位数字格式');
          return;
        }
        const user = store.getUserByStudentId(studentId);
        if (!user || !verifyPassword(password, user.passwordHash)) {
          apiError(res, 401, '学号或密码不正确');
          return;
        }
        const { token, tokenHash } = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
        store.createAuthSession(tokenHash, user.id, expiresAt);
        sendJson(res, 200, { ok: true, user: publicUser(user) }, {
          'Set-Cookie': cookieHeader(req, token)
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const token = requestToken(req);
        if (token) store.deleteAuthSession(hashToken(token));
        sendJson(res, 200, { ok: true }, {
          'Set-Cookie': cookieHeader(req, '', true)
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/auth/me') {
        const user = authUser(req, store);
        sendJson(res, 200, { ok: true, user: publicUser(user) });
        return;
      }

      /**
       * 多媒体上传：前端把图片/录音读成 base64 放在 JSON 里提交，
       * 后端校验 MIME、限制体积、随机改名后落盘到 data/uploads/，返回可访问 URL。
       */
      if (req.method === 'POST' && pathname === '/api/uploads') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req, 6 * 1024 * 1024);
        const kind = body.kind === 'audio' ? 'audio' : 'image';
        const rule = UPLOAD_RULES[kind];
        const mime = String(body.mime || '').toLowerCase();
        if (!rule.types[mime]) {
          apiError(res, 400, kind === 'audio' ? '只支持 webm/m4a/mp3/wav/ogg 音频' : '只支持 png/jpg/webp/gif 图片');
          return;
        }
        const base64 = String(body.data || '').replace(/^data:[^;]+;base64,/, '');
        if (!base64) {
          apiError(res, 400, '上传内容为空');
          return;
        }
        let buffer;
        try {
          buffer = Buffer.from(base64, 'base64');
        } catch {
          apiError(res, 400, '上传内容不是有效的 base64');
          return;
        }
        if (!buffer.length) {
          apiError(res, 400, '上传内容为空');
          return;
        }
        if (buffer.length > rule.maxBytes) {
          apiError(res, 413, `文件过大，${kind === 'audio' ? '录音' : '图片'}请控制在 ${Math.round(rule.maxBytes / 1024 / 1024)}MB 以内`);
          return;
        }
        const fileName = `${kind}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${rule.types[mime]}`;
        await fsp.writeFile(path.join(store.uploadDir, fileName), buffer);
        sendJson(res, 201, {
          ok: true,
          kind,
          mime,
          size: buffer.length,
          url: `/uploads/${fileName}`
        });
        return;
      }

      /** 云端 AI 文案：有密钥走大模型，没有就本地模板降级 */
      if (req.method === 'POST' && pathname === '/api/ai/describe') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const input = {
          name: safeText(body.name, 100),
          cate: safeText(body.cate, 20),
          cond: safeText(body.cond, 20),
          price: numberValue(body.price) || 0,
          oldPrice: numberValue(body.oldPrice) || 0,
          campus: safeText(body.campus, 10),
          tag: safeText(body.tag, 160),
          description: safeText(body.description, 400)
        };
        if (!input.name) {
          apiError(res, 400, '请先填写物品名称，AI 才知道要写什么');
          return;
        }
        const result = await ai.describe(input);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      /**
       * 智能识标签：发布页边写描述边调。
       * 返回三样东西，全部基于描述内容：
       *   1. tags     —— AI 提炼的标签（本地词表降级时也能用）
       *   2. summary  —— 一句话卖点
       *   3. matches  —— 和在售商品的语义相似度 Top3（和求购大厅用的是同一套 similarity）
       * 只读接口，不写库，随便点。
       */
      if (req.method === 'POST' && pathname === '/api/ai/analyze') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const input = {
          name: safeText(body.name, 100),
          cate: safeText(body.cate, 20),
          cond: safeText(body.cond, 20),
          price: numberValue(body.price) || 0,
          tag: safeText(body.tag, 160),
          description: safeText(body.description, 400)
        };
        if (!input.name && !input.description) {
          apiError(res, 400, '先写物品名称或描述，AI 才有东西可读');
          return;
        }

        const analysis = await ai.suggestTags(input);
        let matches = [];
        try {
          const candidates = store.getSaleGoods();
          if (candidates.length) {
            const ranked = await similarity.compareMany(input, candidates);
            matches = ranked.slice(0, 3).map(({ item, score, source }) => ({
              goodsId: item.id,
              name: item.name,
              price: item.price,
              score,
              source
            }));
          }
        } catch (error) {
          console.warn(`[ai] 语义预览失败：${error.message}`);
        }

        sendJson(res, 200, {
          ok: true,
          tags: analysis.tags,
          summary: analysis.summary,
          source: analysis.source,
          model: analysis.model,
          matches,
          similarity: similarity.status
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/goods') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const name = safeText(body.name, 100);
        const cate = safeText(body.cate, 20);
        const condition = safeText(body.cond, 20);
        const campus = safeText(body.campus, 10);
        const location = safeText(body.location, 80);
        const price = numberValue(body.price);
        const oldPrice = numberValue(body.oldPrice ?? body.old ?? price * 3);
        const tag = safeText(body.tag, 160);
        const description = safeText(body.description, 1000);
        // 日期控件：格式非法 / 早于当前时间都拒绝，避免脏数据进库
        const deadlineInput = normalizeDeadline(body.tradeDeadline);
        const audioUrl = /^\/uploads\/[A-Za-z0-9_.-]+$/.test(String(body.audioUrl || ''))
          ? String(body.audioUrl)
          : '';
        if (!name) {
          apiError(res, 400, '请填写物品名称');
          return;
        }
        if (!CATEGORIES.includes(cate)) {
          apiError(res, 400, '请选择有效分类');
          return;
        }
        if (!(price > 0) || !(oldPrice >= price)) {
          apiError(res, 400, '请填写正确的售价和原价');
          return;
        }
        if (!condition) {
          apiError(res, 400, '请选择物品成色');
          return;
        }
        if (!CAMPUSES.includes(campus)) {
          apiError(res, 400, '请选择江安、望江、华西或眉山校区');
          return;
        }
        if (!location) {
          apiError(res, 400, '请填写校内自定义交易地点');
          return;
        }
        if (!tag) {
          apiError(res, 400, '请至少填写一个描述性标签');
          return;
        }
        if (deadlineInput === null) {
          apiError(res, 400, '交易截止时间格式不正确');
          return;
        }
        if (deadlineInput && new Date(deadlineInput.replace(' ', 'T')) <= new Date()) {
          apiError(res, 400, '交易截止时间需要晚于当前时间');
          return;
        }

        const g = store.createGoods({
          name,
          cate,
          price,
          oldPrice,
          cond: condition,
          seller: user.name,
          campus,
          location,
          description,
          tag,
          img: safeText(body.img, 300) || 'images/backpack.jpg',
          tradeDeadline: deadlineInput,
          audioUrl
        }, user);

        if (g.audioUrl) {
          store.createAttachment(g.id, 'audio', g.audioUrl, 'audio/webm', 0);
        }
        if (String(g.img).startsWith('/uploads/')) {
          store.createAttachment(g.id, 'image', g.img, '', 0);
        }

        const wants = store.getWants().filter((want) => want.state !== '已成交');
        if (wants.length) {
          const matches = await similarity.compareMany(g, wants);
          const best = matches[0];
          store.setGoodsAi(g.id, best.score, best.source);
          const refreshed = store.getGoodsById(g.id);
          sendJson(res, 201, { ok: true, goods: refreshed, match: best });
          return;
        }
        sendJson(res, 201, { ok: true, goods: g });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/recommendations') {
        const user = authUser(req, store);
        let reference = null;
        if (user) {
          reference = store.getWants(user.id)[0] || null;
        }
        if (!reference) {
          const wants = store.getWants();
          reference = wants[0] || {
            name: safeText(url.searchParams.get('q'), 100) || '校园学生日常闲置',
            cate: '',
            budget: 0,
            tag: ''
          };
        }
        const candidates = store.getSaleGoods();
        if (!candidates.length) {
          sendJson(res, 200, { ok: true, reference, matches: [], source: similarity.status.transport });
          return;
        }
        const matches = await similarity.compareMany(reference, candidates);
        sendJson(res, 200, {
          ok: true,
          reference,
          matches: matches.slice(0, 6).map(({ item, score, source }) => ({
            goodsId: item.id,
            name: item.name,
            price: item.price,
            old: item.old,
            img: item.img,
            tag: item.tag,
            score,
            source
          })),
          source: matches[0]?.source || 'local'
        });
        return;
      }

      /**
       * 原生 HTML 表单提交入口：POST /api/wants/form
       * ------------------------------------------------------------
       * 这条路专门用来演示老师要求的「纯 HTML FORM → HTTP → 3000 端口 → 数据库」：
       *   <form method="post" action="/api/wants/form">
       * 浏览器自己拼请求、自己跳转，不经过任何 fetch，DevTools 里能看到
       *   Content-Type: application/x-www-form-urlencoded
       *   Form Data: name=...&cate=...&budget=...
       * 处理完回 303 See Other，浏览器再 GET 一次 /want.html?posted=1。
       */
      if (req.method === 'POST' && pathname === '/api/wants/form') {
        const user = authUser(req, store);
        if (!user) {
          redirectWith(res, '/login.html', { next: 'want.html', formError: '请先用 13 位学号登录再提交求购' });
          return;
        }
        const body = await readForm(req);
        const name = safeText(body.name, 120);
        const cate = safeText(body.cate, 20);
        const budget = numberValue(body.budget);
        const tag = safeText(body.tag, 160);
        const fail = (message) => redirectWith(res, '/want.html', { formError: message, formName: name, formTag: tag });
        if (!name) {
          fail('请填写想要求购的物品');
          return;
        }
        if (!CATEGORIES.includes(cate)) {
          fail('请选择有效分类');
          return;
        }
        if (!(budget > 0)) {
          fail('请填写正确的心理预算');
          return;
        }
        if (!tag) {
          fail('请填写用于语义匹配的描述或标签');
          return;
        }
        const want = store.createWant({
          name,
          cate,
          budget,
          tag,
          expectedTime: safeText(body.expectedTime, 30) || '本周内',
          description: safeText(body.description, 1000)
        }, user);
        let matched = 0;
        try {
          const candidates = store.getSaleGoods();
          if (candidates.length) {
            const matches = await similarity.compareMany(want, candidates);
            matched = matches.filter((item) => item.score >= 55).length;
            store.setWantAi(
              want.id,
              matched ? `已匹配 ${matched} 件` : '匹配中',
              matches[0]?.score ?? 0,
              matches[0]?.source || 'local'
            );
          }
        } catch {
          // 相似度服务异常不影响求购落库，页面照常跳转
        }
        redirectWith(res, '/want.html', { posted: '1', matched: String(matched) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/wants') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const name = safeText(body.name, 120);
        const cate = safeText(body.cate, 20);
        const budget = numberValue(body.budget);
        const tag = safeText(body.tag, 160);
        if (!name) {
          apiError(res, 400, '请填写想要求购的物品');
          return;
        }
        if (!CATEGORIES.includes(cate)) {
          apiError(res, 400, '请选择有效分类');
          return;
        }
        if (!(budget > 0)) {
          apiError(res, 400, '请填写正确的心理预算');
          return;
        }
        if (!tag) {
          apiError(res, 400, '请填写用于语义匹配的描述或标签');
          return;
        }
        const want = store.createWant({
          name,
          cate,
          budget,
          tag,
          expectedTime: safeText(body.expectedTime, 30) || '本周内',
          description: safeText(body.description, 1000)
        }, user);
        const candidates = store.getSaleGoods();
        if (!candidates.length) {
          sendJson(res, 201, { ok: true, want });
          return;
        }
        const matches = await similarity.compareMany(want, candidates);
        const matched = matches.filter((item) => item.score >= 55);
        store.setWantAi(
          want.id,
          matched.length ? `已匹配 ${matched.length} 件` : '匹配中',
          matches[0]?.score ?? 0,
          matches[0]?.source || 'local'
        );
        sendJson(res, 201, {
          ok: true,
          want: store.getWantById(want.id),
          matches: matches.slice(0, 3)
        });
        return;
      }

      const wantIdMatch = pathname.match(/^\/api\/wants\/(\d+)$/);
      if (req.method === 'DELETE' && wantIdMatch) {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const want = store.getWantById(Number(wantIdMatch[1]));
        if (!want) {
          apiError(res, 404, '求购信息不存在');
          return;
        }
        if (user.role !== 'admin' && want.userId !== user.id) {
          apiError(res, 403, '只能删除自己发布的求购');
          return;
        }
        store.deleteWant(want.id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/admin/pending') {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        sendJson(res, 200, { ok: true, goods: store.getPendingGoods() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/admin/users') {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        sendJson(res, 200, { ok: true, users: store.getUsers() });
        return;
      }

      const approveMatch = pathname.match(/^\/api\/goods\/(\d+)\/approve$/);
      if (req.method === 'PATCH' && approveMatch) {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        const goods = store.getGoodsById(Number(approveMatch[1]));
        if (!goods) {
          apiError(res, 404, '商品不存在');
          return;
        }
        if (goods.status !== '待审核') {
          apiError(res, 409, '该商品不在待审核状态');
          return;
        }
        sendJson(res, 200, { ok: true, goods: store.setGoodsStatus(goods.id, '在售') });
        return;
      }

      const rejectMatch = pathname.match(/^\/api\/goods\/(\d+)\/reject$/);
      if (req.method === 'PATCH' && rejectMatch) {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        const goods = store.getGoodsById(Number(rejectMatch[1]));
        if (!goods) {
          apiError(res, 404, '商品不存在');
          return;
        }
        store.deleteGoods(goods.id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tags') {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const name = safeText(body.name, 30);
        const cate = safeText(body.cate, 20);
        const weight = numberValue(body.weight ?? 70);
        if (!name || !CATEGORIES.includes(cate) || weight < 1 || weight > 100) {
          apiError(res, 400, '标签名称、分类或权重不合法');
          return;
        }
        try {
          sendJson(res, 201, { ok: true, tag: store.createTag({ name, cate, weight }) });
        } catch (error) {
          if (String(error.message).includes('UNIQUE')) {
            apiError(res, 409, `标签「${name}」已存在`);
            return;
          }
          throw error;
        }
        return;
      }

      const tagMatch = pathname.match(/^\/api\/tags\/(\d+)$/);
      if (req.method === 'PATCH' && tagMatch) {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const updates = {};
        if (body.name !== undefined) updates.name = safeText(body.name, 30);
        if (body.cate !== undefined) {
          if (!CATEGORIES.includes(body.cate)) {
            apiError(res, 400, '分类不合法');
            return;
          }
          updates.cate = body.cate;
        }
        if (body.weight !== undefined) {
          const weight = numberValue(body.weight);
          if (weight < 1 || weight > 100) {
            apiError(res, 400, '标签权重需在 1～100 之间');
            return;
          }
          updates.weight = weight;
        }
        if (body.enabled !== undefined) updates.enabled = Boolean(body.enabled);
        const tag = store.updateTag(Number(tagMatch[1]), updates);
        if (!tag) {
          apiError(res, 404, '标签不存在');
          return;
        }
        sendJson(res, 200, { ok: true, tag });
        return;
      }

      if (req.method === 'DELETE' && tagMatch) {
        const user = requireAdmin(req, res, store);
        if (!user) return;
        if (!store.deleteTag(Number(tagMatch[1]))) {
          apiError(res, 404, '标签不存在');
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      /**
       * 新建 / 复用「我 ↔ 某卖家」的私信会话。
       * 求购大厅、商品详情点「联系卖家」都走这里，保证打开的是那个人的会话，
       * 而不是一个谁都能看的通用聊天页。
       */
      if (req.method === 'POST' && pathname === '/api/sessions') {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const peerId = Number(body.peerId);
        if (!Number.isFinite(peerId) || peerId <= 0) {
          apiError(res, 400, '缺少卖家信息，无法建立会话');
          return;
        }
        if (peerId === user.id) {
          apiError(res, 400, '不能和自己建立私信会话');
          return;
        }
        const peer = store.getUserById(peerId);
        const peerName = safeText(body.peerName, 40) || (peer && peer.name) || '卖家';
        const topic = safeText(body.topic, 60);
        const session = store.openSessionWith(user.id, peerId, peerName, topic);
        sendJson(res, 201, { ok: true, session });
        return;
      }

      const messagesMatch = pathname.match(/^\/api\/sessions\/(\d+)\/messages$/);
      if (req.method === 'GET' && messagesMatch) {
        const session = store.getSessionSummary(Number(messagesMatch[1]));
        if (!session) {
          apiError(res, 404, '会话不存在');
          return;
        }
        // 一对一私信只给当事人看；种子演示会话（ownerId 为空）仍可公开浏览
        if (session.ownerId) {
          const viewer = requireAuth(req, res, store);
          if (!viewer) return;
          if (viewer.id !== session.ownerId) {
            apiError(res, 403, '无权查看该会话');
            return;
          }
        }
        sendJson(res, 200, { ok: true, messages: session.messages });
        return;
      }

      if (req.method === 'POST' && messagesMatch) {
        const user = requireAuth(req, res, store);
        if (!user) return;
        const body = await readJson(req);
        const text = safeText(body.text, 1000);
        if (!text) {
          apiError(res, 400, '请先输入私信内容');
          return;
        }
        const sessionId = Number(messagesMatch[1]);
        const sessions = store.getSessions(user.id);
        if (!sessions.some((session) => session.id === sessionId)) {
          apiError(res, 404, '会话不存在');
          return;
        }
        sendJson(res, 201, { ok: true, message: store.addMessage(sessionId, text) });
        return;
      }

      if (!pathname.startsWith('/api/')) {
        await serveStatic(req, res, rootDir, store.uploadDir);
        return;
      }

      /**
       * 兜底：/api 下的 404 如果来自一次「页面导航」而不是 fetch，
       * 绝不能把 {"ok":false} 直接显示给用户（这就是"提交后满屏 false"的来源）。
       * 判据：POST + Accept 里含 text/html（浏览器表单提交默认带）。
       * 处理：跳回来源页并带一条人话提示。
       */
      if (pathname.startsWith('/api/') && req.method === 'POST' && String(req.headers.accept || '').includes('text/html')) {
        console.warn(`[api] 未匹配的文档型提交：${pathname}，已回退到来源页`);
        let referer = '/index.html';
        try {
          const parsed = new URL(req.headers.referer || '');
          if (parsed.host === req.headers.host) referer = parsed.pathname;
        } catch {
          // referer 非法就用首页
        }
        redirectWith(res, referer, { formError: '提交地址不存在或服务版本过旧，请重启「一键启动.bat」后重试' });
        return;
      }

      apiError(res, 404, 'API 不存在');
    } catch (error) {
      console.error(`[api] ${req.method} ${pathname}:`, error);
      apiError(res, error.statusCode || 500, error.statusCode ? error.message : '服务器内部错误');
    }
  };

  return http.createServer(handler);
}

function loadLocalEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
}

function start() {
  loadLocalEnv();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const app = createApp();
  app.listen(port, host, () => {
    console.log(`校园二手集市已启动：http://localhost:${port}`);
    console.log(`AI 相似度：${process.env.SIMILARITY_API_KEY ? process.env.SIMILARITY_MODEL || 'HTTPS API' : '本地语义降级（可在 .env 配置 API 密钥）'}`);
  });

  const certFile = process.env.HTTPS_CERT_FILE;
  const keyFile = process.env.HTTPS_KEY_FILE;
  if (certFile && keyFile) {
    const httpsPort = Number(process.env.HTTPS_PORT) || 3443;
    const secureServer = https.createServer({
      cert: fs.readFileSync(certFile),
      key: fs.readFileSync(keyFile)
    }, app.listeners('request')[0]);
    secureServer.listen(httpsPort, host, () => {
      console.log(`HTTPS 服务已启动：https://localhost:${httpsPort}`);
    });
  }
}

if (require.main === module) {
  start();
}

module.exports = { createApp };
