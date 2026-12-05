'use strict';

const https = require('node:https');
const { URL } = require('node:url');

const DEFAULT_API_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-4o-mini';
const TIMEOUT_MS = 20000;

/**
 * 本地标签词表：[描述里的可能说法, 统一标签]
 * 只用于没有云端密钥时的降级，覆盖校园二手最常见的品类与属性。
 */
const TAG_DICTIONARY = [
  [['教材', '课本', '教科书', '习题册', '真题'], '教材'],
  [['概率论', '数理统计'], '概率论'],
  [['高数', '高等数学'], '高等数学'],
  [['线性代数'], '线性代数'],
  [['数据结构'], '数据结构'],
  [['四级', 'cet4'], '四级'],
  [['六级', 'cet6'], '六级'],
  [['考研'], '考研'],
  [['英语'], '英语'],
  [['数学'], '数学'],
  [['罗技', 'logitech'], '罗技'],
  [['小米', 'redmi', '红米'], '小米'],
  [['华为', 'huawei'], '华为'],
  [['戴森', 'dyson'], '戴森'],
  [['索尼', 'sony'], '索尼'],
  [['联想', 'lenovo'], '联想'],
  [['苹果', 'apple'], '苹果'],
  [['笔记本', '笔记本电脑', '电脑'], '笔记本电脑'],
  [['平板', 'ipad'], '平板'],
  [['手机', 'iphone', '安卓'], '手机'],
  [['耳机', 'airpods', '蓝牙耳机'], '耳机'],
  [['降噪'], '降噪'],
  [['机械键盘', '键盘'], '键盘'],
  [['鼠标'], '鼠标'],
  [['显示器', '屏幕'], '显示器'],
  [['相机', '单反', '微单'], '相机'],
  [['音箱', '音响', '蓝牙音箱'], '音箱'],
  [['充电器', '充电头', '快充'], '充电器'],
  [['数据线', 'type-c'], '数据线'],
  [['硬盘', '移动硬盘', 'u盘'], '存储'],
  [['台灯', '护眼灯'], '台灯'],
  [['护眼'], '护眼'],
  [['水壶', '电热水壶'], '水壶'],
  [['电饭锅', '电饭煲'], '电饭煲'],
  [['吹风机', '吹风'], '吹风机'],
  [['收纳', '收纳盒', '置物架'], '收纳'],
  [['风扇', '小风扇'], '风扇'],
  [['静音'], '静音'],
  [['加湿器'], '加湿器'],
  [['衣架', '挂衣'], '衣架'],
  [['被', '被子', '床垫', '枕头'], '床品'],
  [['篮球'], '篮球'],
  [['足球'], '足球'],
  [['羽毛球', '球拍'], '球拍'],
  [['网球'], '网球'],
  [['自行车', '单车', '捷安特'], '自行车'],
  [['滑板'], '滑板'],
  [['哑铃', '健身', '瑜伽'], '健身'],
  [['吉他'], '吉他'],
  [['尤克里里'], '尤克里里'],
  [['电子琴', '钢琴'], '键盘乐器'],
  [['小提琴'], '小提琴'],
  [['口琴'], '口琴'],
  [['帆布鞋', '运动鞋', '球鞋', '鞋'], '鞋子'],
  [['外套', '卫衣', 't恤', '羽绒服'], '衣物'],
  [['背包', '双肩包', '书包'], '背包'],
  [['行李箱', '登机箱'], '行李箱'],
  [['帽子', '围巾', '手套'], '配饰'],
  [['全新', '未拆封', '没拆'], '全新'],
  [['九成新', '95新'], '九成新'],
  [['八成新', '8成新'], '八成新'],
  [['自提', '面交', '当面'], '校内自提'],
  [['宿舍'], '宿舍'],
  [['便携'], '便携'],
  [['无线', '蓝牙'], '无线'],
  [['折叠'], '折叠'],
  [['送', '附赠', '赠品'], '含赠品']
];

/**
 * 云端 AI 文案服务（OpenAI 兼容 Chat Completions 协议）
 * - 有 AI_API_KEY：走 HTTPS 调云端大模型
 * - 没有密钥 / 网络失败：本地模板降级，保证课堂演示永远有结果
 * 密钥只存在服务端环境变量里，浏览器拿不到。
 */
class AiService {
  constructor() {
    this.apiUrl = process.env.AI_API_URL || DEFAULT_API_URL;
    this.apiKey = process.env.AI_API_KEY || '';
    this.model = process.env.AI_MODEL || DEFAULT_MODEL;
  }

  get status() {
    return {
      configured: Boolean(this.apiKey),
      transport: this.apiKey ? 'https' : 'local',
      model: this.apiKey ? this.model : '本地模板降级'
    };
  }

  localDescribe(input) {
    const parts = [];
    const cond = input.cond ? `${input.cond}` : '成色良好';
    parts.push(`${cond}的${input.name || '闲置物品'}`);
    if (input.tag) parts.push(`关键词：${String(input.tag).replace(/[,，]/g, '、')}`);
    parts.push(`现价 ${input.price || '面议'} 元${input.oldPrice ? `，原价 ${input.oldPrice} 元` : ''}`);
    if (input.description && String(input.description).trim()) {
      parts.push(String(input.description).trim().replace(/[。；;]+$/, ''));
    }
    parts.push(`支持${input.campus || '校内'}当面验货，有意向的同学可以直接私信我。`);
    return {
      text: parts.join('，').replace(/，，/g, '，').slice(0, 160),
      source: 'local',
      model: '本地模板降级'
    };
  }

  async describe(input) {
    if (!this.apiKey) return this.localDescribe(input);
    try {
      const text = await this.request(input);
      return { text, source: 'ai', model: this.model };
    } catch (error) {
      console.warn(`[ai] 云端文案生成失败，降级到本地模板：${error.message}`);
      return { ...this.localDescribe(input), fallbackReason: error.message };
    }
  }

  /** 本地提标签用的词表：左侧是描述里可能出现的说法，右侧是统一后的标签 */
  localTagHits(input) {
    const text = [input.name, input.description, input.tag].filter(Boolean).join(' ').toLowerCase();
    const hits = [];
    TAG_DICTIONARY.forEach(([words, label]) => {
      if (hits.includes(label)) return;
      if (words.some((word) => text.includes(word))) hits.push(label);
    });
    return hits;
  }

  localSummary(input, hits) {
    const cond = input.cond || '成色良好';
    const cate = input.cate ? `${input.cate}` : '闲置';
    const key = hits.slice(0, 2).join('、');
    return `${cond}的${input.name || cate}${key ? '，关键词：' + key : ''}，支持校内当面交易`.slice(0, 40);
  }

  localTags(input) {
    const manual = String(input.tag || '').split(/[,，、\s]+/).map((item) => item.trim()).filter(Boolean);
    const hits = this.localTagHits(input);
    const tags = [];
    [...manual, ...hits].forEach((tag) => {
      if (tag && !tags.includes(tag)) tags.push(tag);
    });
    if (input.cate && !tags.includes(input.cate)) tags.push(input.cate);
    return {
      tags: tags.slice(0, 6),
      summary: this.localSummary(input, hits),
      source: 'local',
      model: '本地语义降级'
    };
  }

  /**
   * 智能识标签：读名称 + 描述，提炼标签并给一句卖点。
   * 有云端密钥走模型（要 JSON），没有就走本地词表，保证任何环境都能演示。
   */
  async suggestTags(input) {
    if (!this.apiKey) return this.localTags(input);
    try {
      const raw = await this.request(input, {
        system: [
          '你是四川大学校园二手集市的标签助手。',
          '读取用户提供的物品名称、描述、类别、成色，输出 JSON：',
          '{"tags":["3 到 6 个 2~5 字中文标签，按重要度排序"],"summary":"20 字以内一句话卖点"}',
          '标签要具体（如"机械键盘""九成新""静音"），不要整句，不要编造描述里没有的信息。只输出 JSON。'
        ].join(''),
        temperature: 0.2,
        maxTokens: 220,
        maxChars: 600
      });
      const jsonText = (raw.match(/\{[\s\S]*\}/) || [''])[0];
      const parsed = JSON.parse(jsonText);
      const tags = (parsed.tags || [])
        .map((tag) => String(tag).trim())
        .filter((tag) => tag && tag.length <= 8)
        .slice(0, 6);
      if (!tags.length) throw new Error('模型没有返回可用标签');
      return { tags, summary: String(parsed.summary || '').slice(0, 40), source: 'ai', model: this.model };
    } catch (error) {
      console.warn(`[ai] 云端标签提炼失败，降级到本地词表：${error.message}`);
      return { ...this.localTags(input), fallbackReason: error.message };
    }
  }

  request(input, options = {}) {
    let url;
    try {
      url = new URL(this.apiUrl);
    } catch {
      throw new Error('AI_API_URL 不是有效地址');
    }
    if (url.protocol !== 'https:') throw new Error('AI 接口必须使用 HTTPS');

    const system = options.system || [
      '你是四川大学校园二手集市的商品文案助手。',
      '请根据用户给出的物品信息，写一段 60～110 字的中文商品描述。',
      '要求：口语自然、突出成色与适用场景、提示校内当面交易；不要 emoji、不要标题、不要分点、不要编造没有依据的参数。'
    ].join('');

    const body = JSON.stringify({
      model: this.model,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens || 300,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(input) }
      ]
    });

    return new Promise((resolve, reject) => {
      const req = https.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': 'SCU-Secondhand-Market/1.1'
        },
        timeout: TIMEOUT_MS
      }, (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > 1024 * 1024) {
            req.destroy(new Error('AI 接口响应过大'));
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
            reject(new Error(`AI 接口返回非 JSON（HTTP ${res.statusCode}）`));
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(payload?.error?.message || `AI 接口失败（HTTP ${res.statusCode}）`));
            return;
          }
          const text = payload?.choices?.[0]?.message?.content;
          if (!text || typeof text !== 'string') {
            reject(new Error('AI 接口未返回文本内容'));
            return;
          }
          resolve(text.trim().slice(0, options.maxChars || 400));
        });
      });
      req.on('timeout', () => req.destroy(new Error('AI 接口超时')));
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }
}

module.exports = { AiService };
