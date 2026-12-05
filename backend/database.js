'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { OrmDatabase } = require('./orm');
const { defineModels } = require('./models');
const { hashPassword } = require('./security');

const CAMPUSES = ['江安', '望江', '华西', '眉山'];
const CATEGORIES = ['教材书籍', '数码电子', '宿舍生活', '运动器材', '乐器音响', '服饰箱包'];

function nowLabel(date = new Date()) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date).replace(/\//g, '-');
}

class Store {
  constructor(rootDir, options = {}) {
    this.rootDir = rootDir;
    this.dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(rootDir, 'data'));
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.uploadDir = path.join(this.dataDir, 'uploads');
    fs.mkdirSync(this.uploadDir, { recursive: true });

    this.dbPath = path.join(this.dataDir, 'ershou.sqlite');
    // db 仍然是「数据库连接」，只是换成了带模型能力的 OrmDatabase
    this.orm = new OrmDatabase(this.dbPath);
    this.db = this.orm;
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.models = defineModels(this.orm);
    this.createSchema();
    /**
     * 顺序有意义：先把账号（管理员 / 演示同学 / 10 个演示用户）建出来，再导入种子数据。
     * 因为 goods.user_id 有外键指向 users(id)，种子里带 user_id 时如果用户还没建，插入会被外键拦下。
     */
    this.syncAdminFromEnv();
    this.syncDemoStudentFromEnv();
    this.syncDemoUsersFromEnv();
    this.seedIfNeeded();
  }

  /**
   * 建表仍然是 DDL（CREATE TABLE / INDEX），这部分交给数据库迁移更合适；
   * ORM 负责的是「一行一条记录」的增删改查，两者分工在文档里会讲清楚。
   */
  createSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'student',
        campus TEXT,
        major TEXT,
        email TEXT,
        phone TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions_auth (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS goods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        name TEXT NOT NULL,
        cate TEXT NOT NULL,
        price REAL NOT NULL,
        old_price REAL NOT NULL,
        cond TEXT NOT NULL,
        seller TEXT NOT NULL,
        campus TEXT NOT NULL DEFAULT '江安',
        location TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tag TEXT NOT NULL DEFAULT '',
        img TEXT NOT NULL,
        view_count INTEGER NOT NULL DEFAULT 0,
        want_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT '待审核',
        ai_score REAL,
        ai_source TEXT,
        time_label TEXT NOT NULL,
        trade_deadline TEXT,
        audio_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS wants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        name TEXT NOT NULL,
        cate TEXT NOT NULL,
        budget REAL NOT NULL,
        tag TEXT NOT NULL DEFAULT '',
        user_label TEXT NOT NULL,
        expected_time TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT '匹配中',
        description TEXT NOT NULL DEFAULT '',
        ai_score REAL,
        ai_source TEXT,
        time_label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        cate TEXT NOT NULL,
        weight INTEGER NOT NULL DEFAULT 70,
        use_count INTEGER NOT NULL DEFAULT 0,
        week_count INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        last_text TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        owner_id INTEGER,
        peer_id INTEGER,
        peer_name TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        sender TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS similarity_cache (
        text_hash TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        embedding_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS captcha_challenges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        challenge_hash TEXT NOT NULL UNIQUE,
        answer_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS password_reset_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        channel TEXT NOT NULL,
        contact TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        goods_id INTEGER,
        kind TEXT NOT NULL,
        url TEXT NOT NULL,
        mime TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (goods_id) REFERENCES goods(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_goods_status ON goods(status);
      CREATE INDEX IF NOT EXISTS idx_wants_user ON wants(user_id);
      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON sessions_auth(expires_at);
      CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_codes(user_id, channel, created_at);
      CREATE INDEX IF NOT EXISTS idx_captcha_expiry ON captcha_challenges(expires_at);
      CREATE INDEX IF NOT EXISTS idx_attachments_goods ON attachments(goods_id);
    `);

    const userColumns = new Set(this.db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
    if (!userColumns.has('email')) this.db.exec('ALTER TABLE users ADD COLUMN email TEXT');
    if (!userColumns.has('phone')) this.db.exec('ALTER TABLE users ADD COLUMN phone TEXT');

    // v0.2 新增字段：交易截止时间、语音介绍地址（老数据库自动升级）
    const goodsColumns = new Set(this.db.prepare('PRAGMA table_info(goods)').all().map((column) => column.name));
    if (!goodsColumns.has('trade_deadline')) this.db.exec('ALTER TABLE goods ADD COLUMN trade_deadline TEXT');
    if (!goodsColumns.has('audio_url')) this.db.exec('ALTER TABLE goods ADD COLUMN audio_url TEXT');

    // v0.3.2 新增字段：私信会话归属（谁和谁的对话），老库自动升级
    const sessionColumns = new Set(this.db.prepare('PRAGMA table_info(chat_sessions)').all().map((column) => column.name));
    if (!sessionColumns.has('owner_id')) this.db.exec('ALTER TABLE chat_sessions ADD COLUMN owner_id INTEGER');
    if (!sessionColumns.has('peer_id')) this.db.exec('ALTER TABLE chat_sessions ADD COLUMN peer_id INTEGER');
    if (!sessionColumns.has('peer_name')) this.db.exec('ALTER TABLE chat_sessions ADD COLUMN peer_name TEXT');
  }

  seedIfNeeded() {
    const seeded = this.db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get();
    if (seeded) return;

    const seedPath = path.join(__dirname, 'seed.json');
    if (!fs.existsSync(seedPath)) {
      throw new Error(`缺少种子数据：${seedPath}`);
    }
    const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    const now = new Date().toISOString();

    this.db.transaction(() => {
      for (const g of seed.goods || []) {
        this.models.Goods.create({
          id: g.id,
          // 种子里带 userId 时用它（线上演示让每件商品都有卖家，点「私信」才有人可聊）
          userId: Number.isInteger(g.userId) && g.userId > 0 ? g.userId : null,
          name: g.name,
          cate: g.cate,
          price: Number(g.price),
          oldPrice: Number(g.old),
          cond: g.cond,
          seller: g.seller,
          campus: g.campus || '江安',
          location: g.dorm || g.location || '校内公共区域',
          description: g.description || '',
          tag: g.tag || '',
          img: g.img || 'images/backpack.jpg',
          viewCount: Number(g.view) || 0,
          wantCount: Number(g.want) || 0,
          status: g.status || '在售',
          timeLabel: g.time || nowLabel(),
          tradeDeadline: g.tradeDeadline || null,
          audioUrl: g.audioUrl || null,
          createdAt: now,
          updatedAt: now
        });
      }

      for (const w of seed.wants || []) {
        this.models.Want.create({
          id: w.id,
          userId: Number.isInteger(w.userId) && w.userId > 0 ? w.userId : null,
          name: w.name,
          cate: w.cate || '教材书籍',
          budget: Number(w.budget),
          tag: w.tag || '',
          userLabel: w.user || '校园同学',
          expectedTime: w.time || '本周内',
          state: w.state || '匹配中',
          description: w.remark || '',
          timeLabel: w.timeLabel || w.time || nowLabel(),
          createdAt: now
        });
      }

      for (const t of seed.tags || []) {
        this.models.Tag.create({
          id: t.id,
          name: t.name,
          cate: t.cate,
          weight: Number(t.weight),
          useCount: Number(t.use) || 0,
          weekCount: Number(t.week) || 0,
          enabled: Boolean(t.on)
        });
      }

      (seed.sessions || []).forEach((s, index) => {
        this.models.ChatSession.create({
          id: s.id,
          name: s.name,
          lastText: s.last || '',
          sortOrder: index
        });
      });

      for (const m of seed.msgs || []) {
        this.models.Message.create({
          // 原来写死成 1，所有种子消息都堆进第 1 个会话；按消息自己的 sessionId 落位
          sessionId: Number(m.sessionId) || 1,
          sender: m.who === 'me' ? 'me' : 'them',
          text: m.text,
          createdAt: now
        });
      }

      this.db.prepare("INSERT INTO meta (key, value) VALUES ('seeded', '1')").run();
    });
  }

  syncAdminFromEnv() {
    const studentId = process.env.ADMIN_STUDENT_ID || '2026000000001';
    const password = process.env.ADMIN_PASSWORD || 'ScuAdmin2026!';
    const name = process.env.ADMIN_NAME || '平台管理员';
    const email = process.env.ADMIN_EMAIL || `${studentId}@stu.scu.edu.cn`;
    const phone = process.env.ADMIN_PHONE || '13800000000';
    if (!/^\d{13}$/.test(studentId) || password.length < 8) return;

    const existing = this.models.User.findBy({ studentId });
    if (existing) {
      this.models.User.update(existing.id, {
        role: 'admin',
        name,
        email: existing.email || email,
        phone: existing.phone || phone
      });
      return;
    }
    this.models.User.create({
      studentId,
      passwordHash: hashPassword(password),
      name,
      role: 'admin',
      campus: '江安',
      major: '平台管理',
      email,
      phone,
      createdAt: new Date().toISOString()
    });
  }

  syncDemoStudentFromEnv() {
    if (process.env.DEMO_STUDENT_ENABLED === 'false') return;
    const studentId = process.env.DEMO_STUDENT_ID || '2026131400001';
    const password = process.env.DEMO_STUDENT_PASSWORD || 'ScuStudent2026!';
    const name = process.env.DEMO_STUDENT_NAME || '演示同学';
    const email = process.env.DEMO_STUDENT_EMAIL || `${studentId}@stu.scu.edu.cn`;
    const phone = process.env.DEMO_STUDENT_PHONE || '13800000001';
    if (!/^\d{13}$/.test(studentId) || password.length < 8) return;
    const existing = this.models.User.findBy({ studentId });
    if (existing) {
      this.models.User.update(existing.id, {
        email: existing.email || email,
        phone: existing.phone || phone
      });
      return;
    }
    this.createUser({
      studentId,
      passwordHash: hashPassword(password),
      name,
      campus: '江安',
      major: '校园用户',
      email,
      phone,
      role: 'student'
    });
  }

  syncDemoUsersFromEnv() {
    if (process.env.DEMO_USERS_ENABLED === 'false') return;
    const password = process.env.DEMO_USERS_PASSWORD || 'ScuDemo2026!';
    if (password.length < 8) return;
    const names = ['林晓', '周然', '赵一', '何雨', '张文', '李青', '王宁', '陈舟', '苏月', '罗川'];
    const campuses = ['江安', '望江', '华西', '眉山'];
    names.forEach((name, index) => {
      const studentId = `202613140${String(index + 2).padStart(4, '0')}`;
      const email = `${studentId}${String.fromCharCode(64)}stu.scu.edu.cn`;
      const phone = `138${String(index + 2).padStart(8, '0')}`;
      const existing = this.models.User.findBy({ studentId });
      if (existing) {
        this.models.User.update(existing.id, { email, phone });
        return;
      }
      this.models.User.create({
        studentId,
        passwordHash: hashPassword(password),
        name,
        role: 'student',
        campus: campuses[index % campuses.length],
        major: '校园用户',
        email,
        phone,
        createdAt: new Date().toISOString()
      });
    });
  }

  createUser({ studentId, passwordHash, name, campus = '江安', major = '', role = 'student', email = '', phone = '' }) {
    return this.models.User.create({
      studentId,
      passwordHash,
      name,
      role,
      campus,
      major,
      email: email || '',
      phone: phone || '',
      createdAt: new Date().toISOString()
    });
  }

  getUserById(id) {
    return this.models.User.find(id);
  }

  getUserByStudentId(studentId) {
    return this.models.User.findBy({ studentId });
  }

  getUsers() {
    return this.models.User.orderBy('id DESC').all().map((user) => ({
      id: user.id,
      studentId: user.studentId,
      name: user.name,
      role: user.role,
      campus: user.campus,
      major: user.major,
      email: user.email,
      phone: user.phone,
      createdAt: user.createdAt
    }));
  }

  createAuthSession(tokenHash, userId, expiresAt) {
    this.models.AuthSession.create({
      tokenHash,
      userId,
      expiresAt,
      createdAt: new Date().toISOString()
    });
  }

  /**
   * 这里保留一条手写 JOIN：ORM 擅长单表 CRUD，
   * 多表关联查询直接写 SQL 反而更直观（文档里作为「ORM 不是银弹」的例子）。
   */
  getAuthSession(tokenHash) {
    const row = this.db.prepare(`
      SELECT s.token_hash AS tokenHash, s.expires_at AS expiresAt,
             u.id, u.student_id AS studentId, u.name, u.role, u.campus, u.major
      FROM sessions_auth s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(tokenHash, new Date().toISOString());
    return row || null;
  }

  deleteAuthSession(tokenHash) {
    this.models.AuthSession.delete(tokenHash);
  }

  deleteExpiredAuthSessions() {
    this.models.AuthSession.where({ expiresAt: { lte: new Date().toISOString() } }).delete();
  }

  deleteAuthSessionsForUser(userId) {
    this.models.AuthSession.where({ userId }).delete();
  }

  updateUserPassword(userId, passwordHash) {
    this.models.User.update(userId, { passwordHash });
  }

  updateUserProfile(userId, profile) {
    this.models.User.update(userId, {
      name: profile.name,
      email: profile.email || '',
      phone: profile.phone || '',
      campus: profile.campus || '江安'
    });
  }

  createCaptchaChallenge(challengeHash, answerHash, expiresAt) {
    this.models.CaptchaChallenge.create({
      challengeHash,
      answerHash,
      attempts: 0,
      expiresAt,
      createdAt: new Date().toISOString()
    });
  }

  getCaptchaChallenge(challengeHash) {
    return this.models.CaptchaChallenge.findBy({ challengeHash });
  }

  incrementCaptchaAttempts(id) {
    const row = this.models.CaptchaChallenge.find(id);
    if (row) this.models.CaptchaChallenge.update(id, { attempts: row.attempts + 1 });
  }

  markCaptchaUsed(id) {
    this.models.CaptchaChallenge.update(id, { usedAt: new Date().toISOString() });
  }

  createPasswordResetCode(userId, channel, contact, codeHash, expiresAt) {
    this.models.PasswordResetCode.create({
      userId,
      channel,
      contact,
      codeHash,
      attempts: 0,
      expiresAt,
      createdAt: new Date().toISOString()
    });
  }

  getLatestPasswordResetCode(userId, channel, contact) {
    return this.models.PasswordResetCode
      .where({ userId, channel, contact, usedAt: null })
      .orderBy('id DESC')
      .first();
  }

  incrementPasswordResetAttempts(id) {
    const row = this.models.PasswordResetCode.find(id);
    if (row) this.models.PasswordResetCode.update(id, { attempts: row.attempts + 1 });
  }

  markPasswordResetUsed(id) {
    this.models.PasswordResetCode.update(id, { usedAt: new Date().toISOString() });
  }

  deletePasswordResetCodes(userId) {
    this.models.PasswordResetCode.where({ userId }).delete();
  }

  getBootstrap(user = null) {
    /**
     * 商品可见性：
     * - 管理员：全部（含待审核，后台要审）
     * - 普通用户：已上架的 + 自己刚发布的待审核件
     * 最后这条很关键：不给自己的待审核件，用户发完刷新首页什么都看不到，
     * 会以为"发布没成功"。自己的待审核件前端标「审核中（仅自己可见）」。
     */
    const goodsQuery = user?.role === 'admin'
      ? this.models.Goods.orderBy('id DESC')
      : this.models.Goods.where({ status: { ne: '待审核' } }).orderBy('id DESC');
    const goods = goodsQuery.all();
    if (user && user.role !== 'admin') {
      const minePending = this.models.Goods
        .where({ userId: user.id, status: '待审核' })
        .orderBy('id DESC')
        .all();
      minePending.forEach((row) => goods.unshift(row));
    }

    return {
      user: user ? this.publicUser(user) : null,
      goods: goods.map(this.mapGoods),
      wants: this.models.Want.orderBy('id DESC').all().map(this.mapWant),
      tags: this.models.Tag.orderBy('id ASC').all().map(this.mapTag),
      sessions: this.getSessions(user ? user.id : null),
      campuses: CAMPUSES,
      categories: CATEGORIES,
      stats: this.getStats()
    };
  }

  getPendingGoods() {
    return this.models.Goods.where({ status: '待审核' }).orderBy('createdAt ASC').all().map(this.mapGoods);
  }

  getGoodsById(id) {
    const row = this.models.Goods.find(id);
    return row ? this.mapGoods(row) : null;
  }

  getSaleGoods() {
    return this.models.Goods.where({ status: '在售' }).orderBy('id DESC').all().map(this.mapGoods);
  }

  getWants(userId = null) {
    const query = userId
      ? this.models.Want.where({ userId }).orderBy('id DESC')
      : this.models.Want.orderBy('id DESC');
    return query.all().map(this.mapWant);
  }

  getWantById(id) {
    const row = this.models.Want.find(id);
    return row ? this.mapWant(row) : null;
  }

  createGoods(input, user) {
    const now = new Date().toISOString();
    const row = this.models.Goods.create({
      userId: user.id,
      name: input.name,
      cate: input.cate,
      price: input.price,
      oldPrice: input.oldPrice,
      cond: input.cond,
      seller: input.seller || user.name,
      campus: input.campus,
      location: input.location,
      description: input.description || '',
      tag: input.tag || '',
      img: input.img,
      viewCount: 0,
      wantCount: 0,
      status: '待审核',
      timeLabel: nowLabel(),
      tradeDeadline: input.tradeDeadline || null,
      audioUrl: input.audioUrl || null,
      createdAt: now,
      updatedAt: now
    });
    return this.mapGoods(row);
  }

  setGoodsStatus(id, status) {
    this.models.Goods.update(id, { status, updatedAt: new Date().toISOString() });
    return this.getGoodsById(id);
  }

  deleteGoods(id) {
    return this.models.Goods.delete(id) > 0;
  }

  setGoodsAi(id, score, source) {
    this.models.Goods.update(id, { aiScore: score, aiSource: source, updatedAt: new Date().toISOString() });
  }

  createWant(input, user) {
    const now = new Date().toISOString();
    const row = this.models.Want.create({
      userId: user.id,
      name: input.name,
      cate: input.cate,
      budget: input.budget,
      tag: input.tag || '',
      userLabel: user.name,
      expectedTime: input.expectedTime || '本周内',
      state: '匹配中',
      description: input.description || '',
      timeLabel: nowLabel(),
      createdAt: now
    });
    return this.mapWant(row);
  }

  setWantAi(id, state, score, source) {
    this.models.Want.update(id, { state, aiScore: score, aiSource: source });
  }

  deleteWant(id) {
    return this.models.Want.delete(id) > 0;
  }

  createTag(input) {
    return this.mapTag(this.models.Tag.create({
      name: input.name,
      cate: input.cate,
      weight: input.weight,
      useCount: 0,
      weekCount: 0,
      enabled: true
    }));
  }

  updateTag(id, updates) {
    const row = this.models.Tag.find(id);
    if (!row) return null;
    const patch = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.cate !== undefined) patch.cate = updates.cate;
    if (updates.weight !== undefined) patch.weight = updates.weight;
    if (updates.enabled !== undefined) patch.enabled = Boolean(updates.enabled);
    this.models.Tag.update(id, patch);
    return this.mapTag(this.models.Tag.find(id));
  }

  deleteTag(id) {
    return this.models.Tag.delete(id) > 0;
  }

  /**
   * 会话列表。owner_id 为空的会话是种子演示会话（所有人都能看到），
   * 有 owner_id 的只对本人可见 —— 否则 A 和卖家的私信会出现在 B 的聊天页。
   */
  getSessions(userId = null) {
    const rows = this.models.ChatSession.orderBy('sortOrder ASC').orderBy('id ASC').all()
      .filter((session) => !session.ownerId || (userId && session.ownerId === userId));
    return rows.map((session) => ({
      id: session.id,
      name: session.name,
      last: session.lastText,
      peerId: session.peerId || null,
      peerName: session.peerName || null,
      messages: this.models.Message.where({ sessionId: session.id }).orderBy('id ASC').all().map((message) => ({
        id: message.id,
        sender: message.sender,
        text: message.text,
        createdAt: message.createdAt,
        who: message.sender === 'me' ? 'me' : 'him'
      }))
    }));
  }

  /** 拿到「我 ↔ 卖家」的会话；没有就建一个，避免每点一次就多一条重复会话 */
  openSessionWith(userId, sellerId, sellerName, topic = '') {
    const ownerId = Number(userId);
    const peerId = Number(sellerId);
    const peerName = String(sellerName || '').trim().slice(0, 40) || '卖家';
    const title = `与 ${peerName} 的私信`;

    const existed = this.models.ChatSession.where({ ownerId, peerId }).all()[0];
    if (existed) {
      // 之前用过「卖家」这种占位名时，这次拿到真名就顺手刷新，避免会话列表里全是"与 卖家 的私信"
      if (peerName !== '卖家' && existed.peerName !== peerName) {
        this.models.ChatSession.update(existed.id, { name: title, peerName });
      }
      return this.getSessionSummary(existed.id);
    }

    const created = this.models.ChatSession.create({
      name: title,
      lastText: topic ? `我想问一下：${topic}` : '刚刚建立会话',
      sortOrder: 100,
      ownerId,
      peerId,
      peerName
    });
    return this.getSessionSummary(created.id);
  }

  getSessionSummary(sessionId) {
    const session = this.models.ChatSession.find(sessionId);
    if (!session) return null;
    return {
      id: session.id,
      name: session.name,
      last: session.lastText,
      ownerId: session.ownerId || null,
      peerId: session.peerId || null,
      peerName: session.peerName || null,
      messages: this.getMessages(session.id)
    };
  }

  getMessages(sessionId) {
    return this.models.Message.where({ sessionId }).orderBy('id ASC').all().map((message) => ({
      id: message.id,
      sender: message.sender,
      text: message.text,
      createdAt: message.createdAt,
      who: message.sender === 'me' ? 'me' : 'him'
    }));
  }

  addMessage(sessionId, text) {
    const createdAt = new Date().toISOString();
    const message = this.models.Message.create({ sessionId, sender: 'me', text, createdAt });
    this.models.ChatSession.update(sessionId, { lastText: text });
    return {
      id: message.id,
      who: 'me',
      sender: 'me',
      text,
      createdAt
    };
  }

  /** 统计类查询直接交给 SQL：COUNT / GROUP BY 是数据库的强项 */
  getStats() {
    const count = (sql, params = []) => this.db.prepare(sql).get(...params).count;
    return {
      onSale: count("SELECT COUNT(*) AS count FROM goods WHERE status = '在售'"),
      pending: count("SELECT COUNT(*) AS count FROM goods WHERE status = '待审核'"),
      wants: count('SELECT COUNT(*) AS count FROM wants'),
      tags: count('SELECT COUNT(*) AS count FROM tags'),
      users: count('SELECT COUNT(*) AS count FROM users'),
      today: count('SELECT COUNT(*) AS count FROM goods WHERE substr(time_label, 1, 5) = ?', [nowLabel().slice(0, 5)])
    };
  }

  getSimilarityCache(textHash, model) {
    const row = this.models.SimilarityCache.findBy({ textHash, model });
    if (!row || !row.embedding) return null;
    return {
      provider: row.provider,
      model: row.model,
      embedding: row.embedding,
      updatedAt: row.updatedAt
    };
  }

  setSimilarityCache(textHash, provider, model, embedding) {
    this.models.SimilarityCache.upsert({
      textHash,
      provider,
      model,
      embedding,
      updatedAt: new Date().toISOString()
    }, ['textHash']);
  }

  createAttachment(goodsId, kind, url, mime, size) {
    return this.models.Attachment.create({
      goodsId: goodsId || null,
      kind,
      url,
      mime: mime || '',
      size: Number(size) || 0,
      createdAt: new Date().toISOString()
    });
  }

  getAttachments(goodsId) {
    return this.models.Attachment.where({ goodsId }).orderBy('id ASC').all();
  }

  publicUser(user) {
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

  mapGoods = (row) => ({
    id: row.id,
    userId: row.userId,
    name: row.name,
    cate: row.cate,
    price: row.price,
    old: row.oldPrice,
    cond: row.cond,
    seller: row.seller,
    campus: row.campus,
    dorm: row.location,
    location: row.location,
    description: row.description,
    tag: row.tag,
    img: row.img,
    view: row.viewCount,
    want: row.wantCount,
    status: row.status,
    aiScore: row.aiScore,
    aiSource: row.aiSource,
    time: row.timeLabel,
    tradeDeadline: row.tradeDeadline,
    audioUrl: row.audioUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  });

  mapWant = (row) => ({
    id: row.id,
    userId: row.userId,
    name: row.name,
    cate: row.cate,
    budget: row.budget,
    tag: row.tag,
    user: row.userLabel,
    time: row.expectedTime,
    state: row.state,
    description: row.description,
    aiScore: row.aiScore,
    aiSource: row.aiSource,
    timeLabel: row.timeLabel,
    createdAt: row.createdAt
  });

  mapTag = (row) => ({
    id: row.id,
    name: row.name,
    cate: row.cate,
    weight: row.weight,
    use: row.useCount,
    week: row.weekCount,
    on: row.enabled
  });
}

module.exports = { Store, CAMPUSES, CATEGORIES, nowLabel };
