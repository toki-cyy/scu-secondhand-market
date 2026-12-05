/**
 * 外部公开 API 接入示例：Open-Meteo 天气
 * ------------------------------------------------------------
 * 为什么挑这个接口：
 *   1. 完全免费、不需要申请 key，课堂上现场就能跑；
 *   2. HTTPS + 返回标准 JSON，正好演示「服务端发 HTTP 请求 → 解析 JSON → 交给前端」；
 *   3. 有网络就成功、没网络就降级，不影响主流程，不怕教室断网。
 *
 * 设计要点：
 *   - 请求由后端发出（不是浏览器直连），好处是能统一超时、缓存、脱敏；
 *   - 3.5 秒超时 + 10 分钟内存缓存，避免上课时接口抖动拖慢首页；
 *   - 任何失败都不抛错，返回 { ok:false }，前端静默隐藏天气条。
 */

// WMO 天气代码 → 中文描述，http://open-meteo.com/en/docs 有完整表
const WEATHER_CODES = {
  0: '晴',
  1: '晴间多云',
  2: '多云',
  3: '阴',
  45: '有雾',
  48: '雾凇',
  51: '小毛毛雨',
  53: '毛毛雨',
  55: '大毛毛雨',
  56: '冻毛毛雨',
  57: '强冻毛毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '冻雨',
  67: '强冻雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '雪粒',
  80: '阵雨',
  81: '强阵雨',
  82: '暴雨',
  85: '阵雪',
  86: '强阵雪',
  95: '雷阵雨',
  96: '雷阵雨伴冰雹',
  99: '强雷暴'
};

class WeatherService {
  constructor(options = {}) {
    this.city = options.city || '成都';
    this.latitude = options.latitude || 30.66;
    this.longitude = options.longitude || 104.06;
    this.timeoutMs = options.timeoutMs || 6000;
    this.ttlMs = options.ttlMs || 10 * 60 * 1000;
    this.endpoint = options.endpoint || 'https://api.open-meteo.com/v1/forecast';
    this.cache = null;
  }

  get status() {
    return { configured: true, provider: 'open-meteo', city: this.city };
  }

  buildUrl() {
    const query = new URLSearchParams({
      latitude: String(this.latitude),
      longitude: String(this.longitude),
      current: 'temperature_2m,weather_code',
      timezone: 'Asia/Shanghai'
    });
    return `${this.endpoint}?${query.toString()}`;
  }

  /**
   * 返回统一结构，前端只看 ok / text / temperature
   * ok=false 时带 reason，方便答辩时解释降级原因
   */
  async current() {
    const now = Date.now();
    if (this.cache && now - this.cache.at < this.ttlMs) {
      return { ...this.cache.value, cached: true };
    }

    // 首次请求经常卡在 DNS/TLS 握手上（国内直连海外接口尤其明显），
    // 所以失败后再重试一次，两次都失败才认为真的不可用。
    let result = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      result = await this.requestOnce();
      if (result.ok) break;
    }

    if (result.ok) {
      this.cache = { at: now, value: result };
      return { ...result, cached: false };
    }
    // 失败也缓存 60 秒，防止前端反复请求把超时叠加成卡顿
    this.cache = { at: now - this.ttlMs + 60 * 1000, value: result };
    return result;
  }

  async requestOnce() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.buildUrl(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'campus-market/0.3' }
      });
      if (!response.ok) {
        return { ok: false, reason: `上游返回 ${response.status}` };
      }
      const payload = await response.json();
      const current = payload && payload.current ? payload.current : {};
      const temperature = Number(current.temperature_2m);
      if (!Number.isFinite(temperature)) {
        return { ok: false, reason: '上游数据缺少温度字段' };
      }
      return {
        ok: true,
        city: this.city,
        temperature: Math.round(temperature * 10) / 10,
        code: Number(current.weather_code) || 0,
        text: WEATHER_CODES[Number(current.weather_code)] || '天气未知',
        observedAt: current.time || '',
        source: 'open-meteo'
      };
    } catch (error) {
      const reason = error.name === 'AbortError' ? `请求超时（${this.timeoutMs / 1000}s）` : error.message;
      return { ok: false, reason };
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { WeatherService, WEATHER_CODES };
