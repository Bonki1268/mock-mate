import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider } from '@/server/ai/anthropic-provider';
import { FakeProvider } from '@/server/ai/fake-provider';
import { createProvider } from '@/server/ai/factory';
import { aiConfig } from './helpers/ai';

const env = vi.hoisted(() => ({ APP_URL: 'http://localhost:3100' }));
vi.mock('@/server/env', () => ({ getEnv: () => env }));

afterEach(() => {
  delete process.env.MOCKMATE_FAKE_AI;
});

const make = () => createProvider({ connection: aiConfig().connections[0]!, apiKey: 'k' });

describe('MOCKMATE_FAKE_AI', () => {
  it.each(['http://localhost:3100', 'http://127.0.0.1:3000'])('在 %s 換成假服務商', (url) => {
    env.APP_URL = url;
    process.env.MOCKMATE_FAKE_AI = '1';
    expect(make()).toBeInstanceOf(FakeProvider);
  });

  it('APP_URL 不是本機時忽略旗標，使用真的服務商', () => {
    env.APP_URL = 'https://mockmate.school.edu.tw';
    process.env.MOCKMATE_FAKE_AI = '1';
    expect(make()).toBeInstanceOf(AnthropicProvider);
  });

  it('沒有開旗標時使用真的服務商', () => {
    env.APP_URL = 'http://localhost:3100';
    expect(make()).toBeInstanceOf(AnthropicProvider);
  });
});
