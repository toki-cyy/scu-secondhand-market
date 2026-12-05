'use strict';

/**
 * 模型声明（ORM 的「映射表」）
 * 左边是 JS 里的驼峰字段，右边是 SQLite 的真实列名。
 * 以后改表名/列名只需要改这里，业务代码不用动 —— 这就是 ORM 最大的价值。
 */

function defineModels(orm) {
  const User = orm.define('User', {
    table: 'users',
    primaryKey: 'id',
    columns: {
      id: 'id',
      studentId: 'student_id',
      passwordHash: 'password_hash',
      name: 'name',
      role: 'role',
      campus: 'campus',
      major: 'major',
      email: 'email',
      phone: 'phone',
      createdAt: 'created_at'
    }
  });

  const AuthSession = orm.define('AuthSession', {
    table: 'sessions_auth',
    primaryKey: 'tokenHash',
    columns: {
      tokenHash: 'token_hash',
      userId: 'user_id',
      expiresAt: 'expires_at',
      createdAt: 'created_at'
    }
  });

  const Goods = orm.define('Goods', {
    table: 'goods',
    primaryKey: 'id',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
    columns: {
      id: 'id',
      userId: 'user_id',
      name: 'name',
      cate: 'cate',
      price: 'price',
      oldPrice: 'old_price',
      cond: 'cond',
      seller: 'seller',
      campus: 'campus',
      location: 'location',
      description: 'description',
      tag: 'tag',
      img: 'img',
      viewCount: 'view_count',
      wantCount: 'want_count',
      status: 'status',
      aiScore: 'ai_score',
      aiSource: 'ai_source',
      timeLabel: 'time_label',
      tradeDeadline: 'trade_deadline',
      audioUrl: 'audio_url',
      createdAt: 'created_at',
      updatedAt: 'updated_at'
    }
  });

  const Want = orm.define('Want', {
    table: 'wants',
    primaryKey: 'id',
    columns: {
      id: 'id',
      userId: 'user_id',
      name: 'name',
      cate: 'cate',
      budget: 'budget',
      tag: 'tag',
      userLabel: 'user_label',
      expectedTime: 'expected_time',
      state: 'state',
      description: 'description',
      aiScore: 'ai_score',
      aiSource: 'ai_source',
      timeLabel: 'time_label',
      createdAt: 'created_at'
    }
  });

  const Tag = orm.define('Tag', {
    table: 'tags',
    primaryKey: 'id',
    booleans: ['enabled'],
    columns: {
      id: 'id',
      name: 'name',
      cate: 'cate',
      weight: 'weight',
      useCount: 'use_count',
      weekCount: 'week_count',
      enabled: 'enabled'
    }
  });

  const ChatSession = orm.define('ChatSession', {
    table: 'chat_sessions',
    primaryKey: 'id',
    columns: {
      id: 'id',
      name: 'name',
      lastText: 'last_text',
      sortOrder: 'sort_order',
      ownerId: 'owner_id',
      peerId: 'peer_id',
      peerName: 'peer_name'
    }
  });

  const Message = orm.define('Message', {
    table: 'messages',
    primaryKey: 'id',
    columns: {
      id: 'id',
      sessionId: 'session_id',
      sender: 'sender',
      text: 'text',
      createdAt: 'created_at'
    }
  });

  const SimilarityCache = orm.define('SimilarityCache', {
    table: 'similarity_cache',
    primaryKey: 'textHash',
    json: ['embedding'],
    columns: {
      textHash: 'text_hash',
      provider: 'provider',
      model: 'model',
      embedding: 'embedding_json',
      updatedAt: 'updated_at'
    }
  });

  const CaptchaChallenge = orm.define('CaptchaChallenge', {
    table: 'captcha_challenges',
    primaryKey: 'id',
    columns: {
      id: 'id',
      challengeHash: 'challenge_hash',
      answerHash: 'answer_hash',
      attempts: 'attempts',
      expiresAt: 'expires_at',
      usedAt: 'used_at',
      createdAt: 'created_at'
    }
  });

  const PasswordResetCode = orm.define('PasswordResetCode', {
    table: 'password_reset_codes',
    primaryKey: 'id',
    columns: {
      id: 'id',
      userId: 'user_id',
      channel: 'channel',
      contact: 'contact',
      codeHash: 'code_hash',
      attempts: 'attempts',
      expiresAt: 'expires_at',
      usedAt: 'used_at',
      createdAt: 'created_at'
    }
  });

  // 多媒体附件表：一条商品可以挂图片和语音介绍
  const Attachment = orm.define('Attachment', {
    table: 'attachments',
    primaryKey: 'id',
    columns: {
      id: 'id',
      goodsId: 'goods_id',
      kind: 'kind',
      url: 'url',
      mime: 'mime',
      size: 'size',
      createdAt: 'created_at'
    }
  });

  return {
    User,
    AuthSession,
    Goods,
    Want,
    Tag,
    ChatSession,
    Message,
    SimilarityCache,
    CaptchaChallenge,
    PasswordResetCode,
    Attachment
  };
}

module.exports = { defineModels };
