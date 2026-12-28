import { supabase } from '@/integrations/supabase/client';
import { AiRequestFailure } from './aiRequestRecovery';

export const OPENAI_MANUFACTURER_SEARCH = 'https://api.openai.com/v1/responses';

export async function fetchAiProvider(provider: string, url: string, init: RequestInit, apiKeyId?: string | null): Promise<Response> {
  const officialOpenAi = provider.trim().toLowerCase() === 'openai'
    && ['https://api.openai.com/v1/models', 'https://api.openai.com/v1/chat/completions', OPENAI_MANUFACTURER_SEARCH].includes(url);
  if (!officialOpenAi) return fetch(url, init);

  const operation = url.endsWith('/models') ? 'models' : url === OPENAI_MANUFACTURER_SEARCH ? 'manufacturer-search' : 'chat';
  if (operation === 'manufacturer-search' && !apiKeyId) throw new AiRequestFailure('找不到可用的 OpenAI 金鑰。', 'auth');
  const { data, error, response } = await supabase.functions.invoke('openai-proxy', {
    signal: init.signal ?? undefined,
    body: {
      operation,
      apiKeyId: apiKeyId || undefined,
      apiKey: apiKeyId ? undefined : new Headers(init.headers).get('Authorization')?.replace(/^Bearer\s+/i, ''),
      request: operation !== 'models' && typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    },
  });
  if (error) {
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (response) return response;
    throw new AiRequestFailure('無法連到系統的 OpenAI 服務，請檢查系統連線後重試。', 'network');
  }
  return new Response(JSON.stringify(data), {
    status: response?.status ?? 200,
    headers: response?.headers ?? { 'Content-Type': 'application/json' },
  });
}
