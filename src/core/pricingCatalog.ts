import { ProviderId } from './types';

export interface ModelPricing {
  id: string;
  aliases: string[];
  provider: ProviderId;
  inputPer1M: number; // USD per 1M input tokens
  outputPer1M: number; // USD per 1M output tokens
  cacheReadPer1M: number; // USD per 1M cached input tokens
  cacheWritePer1M: number; // USD per 1M cache creation tokens
  downgradeTarget: string | null;
}

// Verified 2025-2026 multi-provider reference token pricing (USD per 1M tokens)
// Aligned with OpenAI, Anthropic, Google Gemini, AWS Bedrock, DeepSeek, xAI, and Mistral official rate cards.
export const PRICING_CATALOG: ModelPricing[] = [
  // === OpenAI ===
  {
    id: 'gpt-4o',
    aliases: ['gpt-4o-2024-08-06', 'gpt-4o-2024-11-20', 'gpt-4o-latest', 'chatgpt-4o-latest'],
    provider: 'openai',
    inputPer1M: 2.5,
    outputPer1M: 10.0,
    cacheReadPer1M: 1.25,
    cacheWritePer1M: 2.5,
    downgradeTarget: 'gpt-4o-mini',
  },
  {
    id: 'gpt-4o-mini',
    aliases: ['gpt-4o-mini-2024-07-18'],
    provider: 'openai',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.15,
    downgradeTarget: null,
  },
  {
    id: 'gpt-4.1',
    aliases: ['gpt-4.1-2025-04-14'],
    provider: 'openai',
    inputPer1M: 2.0,
    outputPer1M: 8.0,
    cacheReadPer1M: 0.5,
    cacheWritePer1M: 2.0,
    downgradeTarget: 'gpt-4.1-mini',
  },
  {
    id: 'gpt-4.1-mini',
    aliases: ['gpt-4.1-mini-2025-04-14'],
    provider: 'openai',
    inputPer1M: 0.4,
    outputPer1M: 1.6,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 0.4,
    downgradeTarget: 'gpt-4.1-nano',
  },
  {
    id: 'gpt-4.1-nano',
    aliases: ['gpt-4.1-nano-2025-04-14'],
    provider: 'openai',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    cacheReadPer1M: 0.025,
    cacheWritePer1M: 0.1,
    downgradeTarget: null,
  },
  {
    id: 'gpt-5',
    aliases: ['gpt-5-2025-08-07', 'gpt-5.1', 'gpt-5.2', 'gpt-5.4'],
    provider: 'openai',
    inputPer1M: 2.5,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.25,
    cacheWritePer1M: 2.5,
    downgradeTarget: 'gpt-5-mini',
  },
  {
    id: 'gpt-5-mini',
    aliases: ['gpt-5-nano'],
    provider: 'openai',
    inputPer1M: 0.25,
    outputPer1M: 2.0,
    cacheReadPer1M: 0.025,
    cacheWritePer1M: 0.25,
    downgradeTarget: null,
  },
  {
    id: 'o1',
    aliases: ['o1-2024-12-17', 'o1-preview'],
    provider: 'openai',
    inputPer1M: 15.0,
    outputPer1M: 60.0,
    cacheReadPer1M: 7.5,
    cacheWritePer1M: 15.0,
    downgradeTarget: 'o4-mini',
  },
  {
    id: 'o3',
    aliases: ['o3-2025-04-16'],
    provider: 'openai',
    inputPer1M: 2.0,
    outputPer1M: 8.0,
    cacheReadPer1M: 0.5,
    cacheWritePer1M: 2.0,
    downgradeTarget: 'o4-mini',
  },
  {
    id: 'o3-mini',
    aliases: ['o3-mini-2025-01-31'],
    provider: 'openai',
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.55,
    cacheWritePer1M: 1.1,
    downgradeTarget: 'gpt-4.1-mini',
  },
  {
    id: 'o4-mini',
    aliases: ['o4-mini-2025-04-16'],
    provider: 'openai',
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.275,
    cacheWritePer1M: 1.1,
    downgradeTarget: 'gpt-4.1-mini',
  },
  {
    id: 'gpt-4-turbo',
    aliases: ['gpt-4-turbo-preview', 'gpt-4-0125-preview', 'gpt-4-1106-preview'],
    provider: 'openai',
    inputPer1M: 10.0,
    outputPer1M: 30.0,
    cacheReadPer1M: 10.0,
    cacheWritePer1M: 10.0,
    downgradeTarget: 'gpt-4.1',
  },
  {
    id: 'text-embedding-3-large',
    aliases: ['text-embedding-3-small'],
    provider: 'openai',
    inputPer1M: 0.13,
    outputPer1M: 0.0,
    cacheReadPer1M: 0.13,
    cacheWritePer1M: 0.13,
    downgradeTarget: null,
  },

  // === Anthropic ===
  {
    id: 'claude-opus-4',
    aliases: ['claude-4-opus', 'claude-opus-4-20250514', 'claude-opus-4.5', 'claude-3-opus-20240229', 'claude-3-opus'],
    provider: 'anthropic',
    inputPer1M: 15.0,
    outputPer1M: 75.0,
    cacheReadPer1M: 1.5,
    cacheWritePer1M: 18.75,
    downgradeTarget: 'claude-sonnet-4',
  },
  {
    id: 'claude-sonnet-4',
    aliases: [
      'claude-4-sonnet',
      'claude-sonnet-4-20250514',
      'claude-sonnet-4.5',
      'claude-3-7-sonnet',
      'claude-3-7-sonnet-20250219',
      'claude-3-5-sonnet',
      'claude-3-5-sonnet-20241022',
      'claude-3-5-sonnet-20240620',
      'anthropic.claude-3-5-sonnet-20241022-v2:0',
    ],
    provider: 'anthropic',
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
    cacheWritePer1M: 3.75,
    downgradeTarget: 'claude-3-5-haiku',
  },
  {
    id: 'claude-3-5-haiku',
    aliases: ['claude-3-5-haiku-20241022', 'claude-haiku-4.5', 'claude-3-haiku', 'claude-3-haiku-20240307'],
    provider: 'anthropic',
    inputPer1M: 0.8,
    outputPer1M: 4.0,
    cacheReadPer1M: 0.08,
    cacheWritePer1M: 1.0,
    downgradeTarget: null,
  },

  // === Google Gemini ===
  {
    id: 'gemini-2.5-pro',
    aliases: ['gemini-2.5-pro-preview', 'gemini-1.5-pro', 'gemini-3-pro'],
    provider: 'google',
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.3125,
    cacheWritePer1M: 1.25,
    downgradeTarget: 'gemini-2.5-flash',
  },
  {
    id: 'gemini-2.5-flash',
    aliases: ['gemini-2.5-flash-preview', 'gemini-2.0-flash', 'gemini-3-flash', 'gemini-1.5-flash'],
    provider: 'google',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.3,
    downgradeTarget: 'gemini-2.5-flash-lite',
  },
  {
    id: 'gemini-2.5-flash-lite',
    aliases: ['gemini-2.0-flash-lite'],
    provider: 'google',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    cacheReadPer1M: 0.025,
    cacheWritePer1M: 0.1,
    downgradeTarget: null,
  },

  // === AWS Bedrock ===
  {
    id: 'bedrock-claude-sonnet',
    aliases: ['us.anthropic.claude-3-7-sonnet', 'anthropic.claude-3-5-sonnet', 'amazon-bedrock-claude-sonnet'],
    provider: 'aws_bedrock',
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
    cacheWritePer1M: 3.75,
    downgradeTarget: 'bedrock-nova-pro',
  },
  {
    id: 'bedrock-nova-pro',
    aliases: ['amazon.nova-pro-v1:0', 'nova-pro'],
    provider: 'aws_bedrock',
    inputPer1M: 0.8,
    outputPer1M: 3.2,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 0.8,
    downgradeTarget: 'bedrock-nova-lite',
  },
  {
    id: 'bedrock-nova-lite',
    aliases: ['amazon.nova-lite-v1:0', 'nova-lite'],
    provider: 'aws_bedrock',
    inputPer1M: 0.06,
    outputPer1M: 0.24,
    cacheReadPer1M: 0.015,
    cacheWritePer1M: 0.06,
    downgradeTarget: null,
  },

  // === DeepSeek, xAI, Mistral ===
  {
    id: 'deepseek-r1',
    aliases: ['deepseek-reasoner'],
    provider: 'deepseek',
    inputPer1M: 0.55,
    outputPer1M: 2.19,
    cacheReadPer1M: 0.14,
    cacheWritePer1M: 0.55,
    downgradeTarget: 'deepseek-chat',
  },
  {
    id: 'deepseek-chat',
    aliases: ['deepseek-v3'],
    provider: 'deepseek',
    inputPer1M: 0.27,
    outputPer1M: 1.1,
    cacheReadPer1M: 0.07,
    cacheWritePer1M: 0.27,
    downgradeTarget: null,
  },
  {
    id: 'grok-3',
    aliases: ['grok-2', 'grok-3-beta'],
    provider: 'xai',
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.75,
    cacheWritePer1M: 3.0,
    downgradeTarget: 'grok-3-mini',
  },
  {
    id: 'grok-3-mini',
    aliases: ['grok-3-mini-beta'],
    provider: 'xai',
    inputPer1M: 0.3,
    outputPer1M: 0.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.3,
    downgradeTarget: null,
  },
  {
    id: 'mistral-large',
    aliases: ['mistral-large-latest', 'mistral-large-2411'],
    provider: 'mistral',
    inputPer1M: 2.0,
    outputPer1M: 6.0,
    cacheReadPer1M: 2.0,
    cacheWritePer1M: 2.0,
    downgradeTarget: 'mistral-small',
  },
  {
    id: 'mistral-small',
    aliases: ['mistral-small-latest'],
    provider: 'mistral',
    inputPer1M: 0.1,
    outputPer1M: 0.3,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 0.1,
    downgradeTarget: null,
  },
];

export function resolveModelPricing(rawModel: string, rawProvider?: string): ModelPricing | null {
  const m = rawModel.trim().toLowerCase();
  const p = (rawProvider || '').trim().toLowerCase();

  // 1. Exact ID or alias match
  for (const entry of PRICING_CATALOG) {
    if (entry.id === m || entry.aliases.some((a) => a.toLowerCase() === m)) {
      return entry;
    }
  }

  // 2. Substring match (prefer longer specific IDs first, e.g., gpt-4o-mini before gpt-4o)
  const sorted = [...PRICING_CATALOG].sort((a, b) => b.id.length - a.id.length);
  for (const entry of sorted) {
    if (m.includes(entry.id) || entry.aliases.some((a) => m.includes(a.toLowerCase()))) {
      return entry;
    }
  }

  // 3. Family heuristics for SKU descriptions (e.g. GCP / AWS invoice lines)
  if (m.includes('sonnet')) return PRICING_CATALOG.find((x) => x.id === 'claude-sonnet-4') || null;
  if (m.includes('opus')) return PRICING_CATALOG.find((x) => x.id === 'claude-opus-4') || null;
  if (m.includes('haiku')) return PRICING_CATALOG.find((x) => x.id === 'claude-3-5-haiku') || null;
  if (m.includes('gemini') && m.includes('pro')) return PRICING_CATALOG.find((x) => x.id === 'gemini-2.5-pro') || null;
  if (m.includes('gemini') && m.includes('flash')) return PRICING_CATALOG.find((x) => x.id === 'gemini-2.5-flash') || null;
  if (p.includes('openai') && m.includes('mini')) return PRICING_CATALOG.find((x) => x.id === 'gpt-4o-mini') || null;
  if (p.includes('openai') && m.includes('gpt-4')) return PRICING_CATALOG.find((x) => x.id === 'gpt-4o') || null;

  return null;
}

export function inferProvider(rawProvider: string | undefined, rawModel: string): ProviderId {
  const p = (rawProvider || '').toLowerCase();
  const m = rawModel.toLowerCase();
  if (p.includes('bedrock') || p.includes('aws') || m.includes('bedrock') || m.includes('amazon.nova')) {
    return 'aws_bedrock';
  }
  if (p.includes('openai') || m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') || m.includes('text-embedding')) {
    return 'openai';
  }
  if (p.includes('anthropic') || m.includes('claude')) {
    return 'anthropic';
  }
  if (p.includes('google') || p.includes('gcp') || p.includes('vertex') || m.includes('gemini')) {
    return 'google';
  }
  if (p.includes('deepseek') || m.includes('deepseek')) {
    return 'deepseek';
  }
  if (p.includes('xai') || m.includes('grok')) {
    return 'xai';
  }
  if (p.includes('mistral') || m.includes('mistral')) {
    return 'mistral';
  }
  return 'unknown';
}

export function computeTokenCostUsd(
  pricing: ModelPricing | null,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number,
  cacheWriteTokens: number
): number {
  if (!pricing) return 0;
  // Uncached input tokens = inputTokens if cacheRead is tracked separately; guard against negative
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * pricing.inputPer1M +
    (Math.max(0, outputTokens) / 1_000_000) * pricing.outputPer1M +
    (Math.max(0, cacheReadTokens) / 1_000_000) * pricing.cacheReadPer1M +
    (Math.max(0, cacheWriteTokens) / 1_000_000) * pricing.cacheWritePer1M;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
