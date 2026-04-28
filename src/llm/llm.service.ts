import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Groq from 'groq-sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
// eslint-disable-next-line @typescript-eslint/no-var-requires
// undici loaded dynamically in patchGlobalFetch

export type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
};

export type ToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
};

export type LlmResponse = {
  content: string | null;
  tool_calls?: Array<{
    id: string;
    function: { name: string; arguments: string };
  }>;
  finish_reason: string;
};

const GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b',
];

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private groq: Groq | null = null;
  private gemini: GoogleGenerativeAI | null = null;
  private geminiModel: string;
  private groqPrimaryModel: string;


  constructor(private config: ConfigService) {
    const groqKey   = this.config.get<string>('GROQ_API_KEY');
    const geminiKey = this.config.get<string>('GEMINI_API_KEY');
    const proxyUrl  = this.config.get<string>('HTTPS_PROXY') || this.config.get<string>('SOCKS_PROXY');

    // Setup proxy agent
    if (proxyUrl) {
      try {
        this.patchGlobalFetch(proxyUrl);
      } catch (e) {
        this.logger.error(`Proxy init error: ${e.message}`);
      }
    }

    if (geminiKey) {
      this.gemini = new GoogleGenerativeAI(geminiKey);
      this.geminiModel = this.config.get<string>('GEMINI_MODEL', 'gemini-2.0-flash');
      this.logger.log(`Gemini ready (${this.geminiModel})`);
    }

    if (groqKey) {
      this.groq = new Groq({ apiKey: groqKey });
      this.groqPrimaryModel = this.config.get<string>('GROQ_MODEL', 'llama-3.3-70b-versatile');
      this.logger.log(`Groq ready (${this.groqPrimaryModel})`);
    }

    if (!groqKey && !geminiKey) {
      this.logger.error('Нет ни одного LLM ключа! Добавь GEMINI_API_KEY или GROQ_API_KEY в .env');
    }
  }

  /**
   * Patches globalThis.fetch to route all requests through the proxy.
   * This is needed because @google/generative-ai uses native fetch internally.
   */
  private patchGlobalFetch(proxyUrl: string) {
    // Patch globalThis.fetch to selectively proxy only Google API calls.
    // SAP and other internal requests go direct.
    try {
      const { fetch: undiciFetch, ProxyAgent: UndiciProxyAgent } = require('undici');
      const dispatcher = new UndiciProxyAgent(proxyUrl);
      const originalFetch = globalThis.fetch;

      (globalThis as any).fetch = (input: any, init: any = {}) => {
        const url = typeof input === 'string' ? input
          : (input instanceof URL ? input.href : input?.url ?? '');
        if (url.includes('googleapis.com') || url.includes('generativelanguage')) {
          return undiciFetch(input, { ...init, dispatcher });
        }
        return originalFetch(input, init);
      };

      this.logger.log(`Fetch patched: Google APIs → proxy ${proxyUrl}, others → direct`);
    } catch (e) {
      this.logger.error(`Failed to patch fetch: ${e.message}`);
    }
  }

  async chat(messages: Message[], tools?: ToolDefinition[]): Promise<LlmResponse> {
    const errors: string[] = [];

    // 1. Gemini
    if (this.gemini) {
      try {
        return await this.callGemini(messages, tools);
      } catch (err) {
        const msg = err?.message?.slice(0, 200);
        this.logger.warn(`Gemini error: ${msg}`);
        errors.push(`Gemini: ${msg}`);
      }
    }

    // 2. Groq fallback chain
    if (this.groq) {
      const models = [this.groqPrimaryModel, ...GROQ_MODELS]
        .filter(Boolean)
        .filter((m, i, arr) => arr.indexOf(m) === i);

      for (const model of models) {
        try {
          return await this.callGroq(messages, tools, model);
        } catch (err) {
          const isSkippable =
            err?.status === 429 || err?.status === 413 ||
            err?.message?.includes('429') || err?.message?.includes('413') ||
            err?.message?.includes('rate_limit') || err?.message?.includes('Request too large') ||
            err?.message?.includes('decommissioned') || err?.message?.includes('not supported');
          if (isSkippable) {
            const msg = err?.message?.slice(0, 80);
            this.logger.warn(`Groq ${model} skipped: ${msg}`);
            errors.push(`Groq/${model}: ${msg}`);
            continue;
          }
          throw err;
        }
      }
    }

    throw new Error(`Все LLM провайдеры недоступны:\n${errors.join('\n')}`);
  }

  // ── Gemini ────────────────────────────────────────────────────────────────

  private async callGemini(messages: Message[], tools?: ToolDefinition[]): Promise<LlmResponse> {
    const modelParams: any = {
      model: this.geminiModel,
      ...(tools?.length ? {
        tools: [{
          functionDeclarations: tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parameters: t.function.parameters,
          })),
        }],
      } : {}),
    };

    const model = this.gemini.getGenerativeModel(modelParams);

    const systemMsg = messages.find((m) => m.role === 'system');
    const chatMessages = messages.filter((m) => m.role !== 'system');
    const rawHistory = chatMessages.slice(0, -1);
    const pendingToolCalls: Record<string, string> = {};
    const pairs: any[] = [];

    for (const m of rawHistory) {
      if (m.role === 'user') {
        pairs.push({ role: 'user', parts: [{ text: m.content ?? '' }] });
      } else if (m.role === 'assistant') {
        if ((m as any).tool_calls?.length) {
          const parts = (m as any).tool_calls.map((tc: any) => {
            pendingToolCalls[tc.id] = tc.function.name;
            let args = {};
            try { args = JSON.parse(tc.function.arguments); } catch {}
            return { functionCall: { name: tc.function.name, args } };
          });
          pairs.push({ role: 'model', parts });
        } else if (m.content) {
          pairs.push({ role: 'model', parts: [{ text: m.content }] });
        }
      } else if (m.role === 'tool') {
        const fnName = pendingToolCalls[(m as any).tool_call_id] ?? 'unknown';
        let resultObj: any = { result: m.content };
        try {
          const parsed = JSON.parse(m.content);
          if (typeof parsed === 'object' && parsed !== null) resultObj = parsed;
        } catch {}
        pairs.push({
          role: 'function',
          parts: [{ functionResponse: { name: fnName, response: resultObj } }],
        });
      }
    }

    const startIdx = pairs.findIndex((p) => p.role === 'user');
    const history = startIdx >= 0 ? pairs.slice(startIdx) : [];

    const lastMsg = chatMessages[chatMessages.length - 1];
    const lastPart = lastMsg?.role === 'user'
      ? [{ text: lastMsg.content ?? '' }]
      : [{ text: '' }];

    const chat = model.startChat({
      history,
      ...(systemMsg ? {
        systemInstruction: {
          role: 'system',
          parts: [{ text: systemMsg.content }],
        },
      } : {}),
    });

    const result = await chat.sendMessage(lastPart);
    const candidate = result.response.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];

    const fnCalls = parts.filter((p: any) => p.functionCall);
    if (fnCalls.length > 0) {
      return {
        content: null,
        tool_calls: fnCalls.map((p: any, i: number) => ({
          id: `gemini_tc_${Date.now()}_${i}`,
          function: {
            name: p.functionCall.name,
            arguments: JSON.stringify(p.functionCall.args ?? {}),
          },
        })),
        finish_reason: 'tool_calls',
      };
    }

    const text = parts.filter((p: any) => p.text).map((p: any) => p.text).join('');
    return { content: text || null, finish_reason: 'stop' };
  }

  // ── Groq ──────────────────────────────────────────────────────────────────

  private async callGroq(messages: Message[], tools: ToolDefinition[], model: string): Promise<LlmResponse> {
    const params: any = { model, messages: messages as any, max_tokens: 4096 };
    if (tools?.length) { params.tools = tools as any; params.tool_choice = 'auto'; }

    const completion = await this.groq.chat.completions.create(params);
    const choice = completion.choices[0];
    return {
      content: choice.message.content,
      tool_calls: choice.message.tool_calls?.map((tc) => ({
        id: tc.id,
        function: { name: (tc as any).function.name, arguments: (tc as any).function.arguments },
      })),
      finish_reason: choice.finish_reason,
    };
  }
}
