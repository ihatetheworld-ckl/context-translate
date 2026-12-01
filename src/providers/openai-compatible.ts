import { buildTranslationMessages } from '@/engine/prompt';
import { JsonlStreamParser } from '@/engine/stream-parser';
import { isApiConfigReady, normalizeBaseUrl } from '@/shared/storage';
import type { ApiConfig, PageContext, TranslationItem, UserSettings } from '@/shared/types';

export interface OpenAITranslateParams {
  items: TranslationItem[];
  context: PageContext;
  settings: UserSettings;
  sourceLang: string;
  targetLang: string;
  signal?: AbortSignal;
  onItem: (id: string, translatedText: string) => void;
}

class RetryableHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

function formatHttpError(status: number, bodyText: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string }; message?: string };
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = bodyText.slice(0, 140);
  }

  if (status === 401 || status === 403) {
    return `API 鉴权失败 (${status})，请检查 API Key 是否有效${detail ? `：${detail}` : ''}`;
  }
  if (status === 404) {
    return `API 地址或模型不存在 (404)，请检查 Base URL 与 Model 名称${detail ? `：${detail}` : ''}`;
  }
  if (status === 429) {
    return `API 请求频率超限或额度不足 (429)${detail ? `：${detail}` : ''}`;
  }
  return `翻译接口返回错误 (${status})${detail ? `：${detail}` : ''}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

function buildHeaders(api: ApiConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (api.apiKey.trim()) {
    headers.Authorization = `Bearer ${api.apiKey.trim()}`;
  }
  return headers;
}

export async function translateBatchOpenAI(params: OpenAITranslateParams): Promise<void> {
  const { items, context, settings, sourceLang, targetLang, signal, onItem } = params;
  if (items.length === 0) return;

  if (!isApiConfigReady(settings.api)) {
    throw new Error('尚未配置有效的 LLM API Key 或接口地址，请前往设置页完成配置。');
  }

  const endpoint = `${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`;
  const messages = buildTranslationMessages(items, context, {
    sourceLang,
    targetLang,
    style: settings.style,
    glossary: settings.glossary,
  });

  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: buildHeaders(settings.api),
        body: JSON.stringify({
          model: settings.api.model.trim(),
          messages,
          temperature: settings.api.temperature ?? 0.2,
          stream: true,
        }),
        signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const msg = formatHttpError(response.status, errText);
        if (response.status === 429 || response.status >= 500) {
          throw new RetryableHttpError(msg, response.status);
        }
        throw new Error(msg);
      }

      const contentType = response.headers.get('content-type') || '';
      const parser = new JsonlStreamParser();

      if (!response.body || contentType.includes('application/json')) {
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content ?? '';
        for (const item of parser.feed(content)) {
          onItem(item.id, item.t);
        }
        for (const item of parser.flush()) {
          onItem(item.id, item.t);
        }
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        let lineEnd = sseBuffer.indexOf('\n');
        while (lineEnd !== -1) {
          const rawLine = sseBuffer.slice(0, lineEnd).trim();
          sseBuffer = sseBuffer.slice(lineEnd + 1);
          lineEnd = sseBuffer.indexOf('\n');

          if (!rawLine || !rawLine.startsWith('data:')) continue;
          const payload = rawLine.slice(5).trim();
          if (payload === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
            };
            const delta =
              parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
            if (delta) {
              const emitted = parser.feed(delta);
              for (const item of emitted) {
                onItem(item.id, item.t);
              }
            }
          } catch {
            // ignore incomplete/keepalive SSE frame
          }
        }
      }

      const remaining = decoder.decode();
      if (remaining) {
        for (const item of parser.feed(remaining)) {
          onItem(item.id, item.t);
        }
      }
      for (const item of parser.flush()) {
        onItem(item.id, item.t);
      }
      return;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      lastError = err;
      const isRetryable =
        err instanceof RetryableHttpError || err instanceof TypeError;
      if (isRetryable && attempt < maxAttempts - 1) {
        await sleep(600 * Math.pow(2, attempt), signal);
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('翻译请求失败');
}

export async function testOpenAIConnection(
  api: ApiConfig
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (!isApiConfigReady(api)) {
    return {
      ok: false,
      latencyMs: 0,
      message: '请填写完整的接口地址（Base URL）、模型名称与 API Key',
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const endpoint = `${normalizeBaseUrl(api.baseUrl)}/chat/completions`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: buildHeaders(api),
      body: JSON.stringify({
        model: api.model.trim(),
        messages: [
          {
            role: 'user',
            content: 'Reply with OK only.',
          },
        ],
        max_tokens: 8,
        temperature: 0,
        stream: false,
      }),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - start;
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        latencyMs,
        message: formatHttpError(response.status, errText),
      };
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';
    return {
      ok: true,
      latencyMs,
      message: `连接成功 (${latencyMs}ms)，模型响应: ${reply.slice(0, 32)}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    if ((err as Error)?.name === 'AbortError') {
      return { ok: false, latencyMs, message: '请求超时（15 秒），请检查网络或接口地址' };
    }
    return {
      ok: false,
      latencyMs,
      message: `连接异常：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
