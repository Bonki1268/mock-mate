import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { describeAnthropicError } from '@/server/ai/anthropic-provider';

const badRequest = (message: string) =>
  new Anthropic.BadRequestError(
    400,
    { type: 'error', error: { type: 'invalid_request_error', message } },
    message,
    new Headers(),
  );

describe('Anthropic 錯誤原因', () => {
  it('餘額不足說明要儲值，不帶對方的原文', () => {
    const text = describeAnthropicError(
      badRequest('Your credit balance is too low to access the Anthropic API.'),
    );
    expect(text).toBe(
      'Anthropic 帳戶餘額不足，請到 Anthropic Console 的 Plans & Billing 儲值後再試。',
    );
  });

  it('其他 400 只說狀態碼', () => {
    expect(describeAnthropicError(badRequest('max_tokens: too large'))).toBe(
      'AI 服務回報錯誤（400）。',
    );
  });
});
