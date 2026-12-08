const API = 'http://127.0.0.1:8025/api/v1';

export type ReceivedMail = { subject: string; text: string; to: string; link: string | null };

export async function clearMailbox(): Promise<void> {
  const res = await fetch(`${API}/messages`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Mailpit 清不掉信件：${res.status}。請先執行 npm run db:up。`);
}

/** 等到寄給某個信箱的信出現在 Mailpit，回傳內文與其中第一個連結。 */
export async function waitForMail(to: string, timeoutMs = 15_000): Promise<ReceivedMail> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${API}/search?query=${encodeURIComponent(`to:${to}`)}`);
    const list = (await res.json()) as { messages: { ID: string }[] };
    if (list.messages.length > 0) {
      const detail = (await (await fetch(`${API}/message/${list.messages[0]!.ID}`)).json()) as {
        Subject: string;
        Text: string;
      };
      return {
        subject: detail.Subject,
        text: detail.Text,
        to,
        link: /https?:\/\/\S+/.exec(detail.Text)?.[0] ?? null,
      };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`等不到寄給 ${to} 的信`);
}

export async function mailCount(to: string): Promise<number> {
  const res = await fetch(`${API}/search?query=${encodeURIComponent(`to:${to}`)}`);
  return ((await res.json()) as { messages: unknown[] }).messages.length;
}
