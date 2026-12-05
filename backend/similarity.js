const crypto = require('node:crypto');
const https = require('node:https');
const { URL } = require('node:url');

const DEFAULT_API_URL = 'https://api.openai.com/v1/embeddings';
const DEFAULT_MODEL = 'text-embedding-3-small';
const REQUEST_TIMEOUT_MS = 15000;

const SYNONYMS = new Map([
  ['课本', '教材'],
  ['书', '教材'],
  ['电脑', '数码'],
  ['平板', '数码'],
  ['耳麦', '耳机'],
  ['耳机', '耳机'],
  ['键盘', '键盘'],
  ['鼠标', '鼠标'],
  ['自行车', '自行车'],
  ['单车', '自行车'],
  ['吉他', '吉他'],
  ['台灯', '台灯'],
  ['水壶', '水壶'],
  ['行李箱', '箱包'],
  ['书包', '箱包'],
  ['双肩包', '箱包']
]);

function normalizeText(text) {
  let value = String(text || '')
    .toLowerCase()
    .replace(/[，。！？、；：,.!?;:'"“”‘’（）()[\]{}<>《》]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [source, target] of SYNONYMS) {
    value = value.split(source).join(` ${target} `);
  }
  return value.replace(/\s+/g, ' ').trim();
}

function tokenize(text) {
  const normalized = normalizeText(text);
  const tokens = new Set();
  const words = normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]{2,}/g) || [];
  for (const word of words) {
    if (/^[a-z0-9]+$/.test(word)) {
      if (word.length > 1) tokens.add(word);
      continue;
    }
    if (word.length <= 2) {
      tokens.add(word);
      continue;
    }
    for (let i = 0; i < word.length - 1; i += 1) {
      const pair = word.slice(i, i + 2);
      if (!/的|了|和|与|及|或/.test(pair)) tokens.add(pair);
    }
  }
  return tokens;
}

function lexicalSimilarity(left, right) {
  const a = tokenize(left);
  const b = tokenize(right);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared += 1;
  }
  return shared / Math.sqrt(a.size * b.size);
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function requestEmbeddings(urlValue, apiKey, model, input) {
  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error('SIMILARITY_API_URL 不是有效地址');
  }
  if (url.protocol !== 'https:') {
    throw new Error('相似度 API 必须使用 HTTPS 通信');
  }

  const body = JSON.stringify({ model, input });
  const options = {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port || 443,
    path: `${url.pathname}${url.search}`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      'User-Agent': 'SCU-Secondhand-Market/1.0'
    },
    timeout: REQUEST_TIMEOUT_MS
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > 8 * 1024 * 1024) {
          req.destroy(new Error('相似度 API 响应过大'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          reject(new Error(`相似度 API 返回非 JSON 数据（HTTP ${res.statusCode}）`));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(payload?.error?.message || `相似度 API 请求失败（HTTP ${res.statusCode}）`));
          return;
        }
        const embeddings = payload?.data
          ?.slice()
          .sort((a, b) => a.index - b.index)
          .map((item) => item.embedding);
        if (!Array.isArray(embeddings) || embeddings.length !== input.length) {
          reject(new Error('相似度 API 未返回预期的向量数量'));
          return;
        }
        resolve(embeddings);
      });
    });
    req.on('timeout', () => req.destroy(new Error('相似度 API 请求超时')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

class SimilarityService {
  constructor(store) {
    this.store = store;
    this.apiUrl = process.env.SIMILARITY_API_URL || DEFAULT_API_URL;
    this.apiKey = process.env.SIMILARITY_API_KEY || '';
    this.model = process.env.SIMILARITY_MODEL || DEFAULT_MODEL;
  }

  get status() {
    return {
      configured: Boolean(this.apiKey),
      transport: this.apiKey ? 'https' : 'local',
      model: this.apiKey ? this.model : '本地语义降级'
    };
  }

  async embed(texts) {
    if (!texts.length) return { embeddings: [], source: 'local' };
    if (!this.apiKey) {
      return { embeddings: texts.map(() => null), source: 'local' };
    }

    const results = new Array(texts.length);
    const missing = [];
    const missingIndexes = [];
    texts.forEach((text, index) => {
      const cached = this.store.getSimilarityCache(hashText(text), this.model);
      if (cached) {
        results[index] = cached.embedding;
      } else {
        missing.push(text);
        missingIndexes.push(index);
      }
    });

    if (missing.length) {
      const fresh = await requestEmbeddings(this.apiUrl, this.apiKey, this.model, missing);
      fresh.forEach((embedding, freshIndex) => {
        const originalIndex = missingIndexes[freshIndex];
        results[originalIndex] = embedding;
        this.store.setSimilarityCache(hashText(texts[originalIndex]), 'openai-compatible', this.model, embedding);
      });
    }
    return { embeddings: results, source: 'ai' };
  }

  combine(semantic, categoryA, categoryB, priceA, priceB) {
    const categoryScore = categoryA && categoryB && categoryA === categoryB ? 1 : 0;
    let priceScore = 0;
    if (Number(priceA) > 0 && Number(priceB) > 0) {
      priceScore = Math.max(0, 1 - Math.abs(Number(priceA) - Number(priceB)) / Math.max(Number(priceA), Number(priceB)));
    }
    return Math.max(0, Math.min(1, semantic * 0.78 + categoryScore * 0.12 + priceScore * 0.1));
  }

  async compareMany(reference, candidates) {
    const refText = [reference.name, reference.tag, reference.description, reference.cate].filter(Boolean).join(' ');
    const candidateTexts = candidates.map((item) => [item.name, item.tag, item.description, item.cate].filter(Boolean).join(' '));
    let embeddings;
    let source;
    try {
      const embedded = await this.embed([refText, ...candidateTexts]);
      embeddings = embedded.embeddings;
      source = embedded.source;
      if (source === 'ai') {
        return candidates.map((item, index) => ({
          item,
          score: Math.round(this.combine(
            cosineSimilarity(embeddings[0], embeddings[index + 1]),
            reference.cate,
            item.cate,
            reference.price ?? reference.budget,
            item.price
          ) * 100),
          source
        })).sort((a, b) => b.score - a.score);
      }
    } catch (error) {
      console.warn(`[similarity] HTTPS API 调用失败，降级到本地语义：${error.message}`);
    }

    return candidates.map((item) => ({
      item,
      score: Math.round(this.combine(
        lexicalSimilarity(refText, candidateTexts[candidates.indexOf(item)]),
        reference.cate,
        item.cate,
        reference.price ?? reference.budget,
        item.price
      ) * 100),
      source: 'local'
    })).sort((a, b) => b.score - a.score);
  }
}

module.exports = { SimilarityService, lexicalSimilarity, cosineSimilarity };
