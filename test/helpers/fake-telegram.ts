// T190 (D4): a real Telegram bridge talking to a fake Telegram API on 127.0.0.1, so a test sends it
// messages and button presses and reads what it answered (instead of reading telegram.ts as text).
import { TELEGRAM_VAULT, TelegramBridge } from '../../src/bridges/telegram.ts';
import { listen, readBody, type TestApp } from '../helpers.ts';

export interface FakeTelegram {
  bridge: TelegramBridge;
  /** Every call the bridge made to the Telegram API (method and JSON body). */
  sent: { method: string; body: Record<string, unknown> }[];
  /** A text message in a chat (private: the chat id is the sender's id). */
  message: (o: { chat: number; type?: 'private' | 'group'; from: number; text: string }) => Promise<void>;
  /** A button press (callback query) with this data. */
  press: (o: { from: number; data: string; chat?: number }) => Promise<string | undefined>;
}

/** Starts the bridge for `app` with `ownerChatId` as the owner; stopped when the test ends. */
export async function fakeTelegram(t: { after: (fn: () => void) => void }, app: TestApp, ownerChatId = 1001): Promise<FakeTelegram> {
  const sent: FakeTelegram['sent'] = [];
  const { server, url } = await listen(async (req, res) => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot' } : method === 'sendMessage' ? { message_id: sent.length } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  const cur = app.settings.get() as { telegram?: Record<string, unknown> };
  app.settings.update({ telegram: { enabled: true, allowOthers: true, mirror: false, ...cur.telegram, ownerChatId } } as never);
  app.vault.set(TELEGRAM_VAULT, '123456789:AAHabcdefghijklmnopqrstuvwxyz0123');
  const bridge = new TelegramBridge(app, { apiBase: url });
  await bridge.restart();
  t.after(() => {
    bridge.stop();
    server.close();
  });
  let id = 1;
  const message: FakeTelegram['message'] = async (o) => {
    const type = o.type ?? 'private';
    await bridge.handle({ update_id: id++, message: { message_id: id++, chat: { id: o.chat, type, ...(type === 'group' ? { title: 'Family' } : {}) }, from: { id: o.from, first_name: 'X' }, text: o.text } } as never);
  };
  const press: FakeTelegram['press'] = async (o) => {
    const qid = `q${id++}`;
    await bridge.handle({ update_id: id++, callback_query: { id: qid, from: { id: o.from, first_name: 'X' }, data: o.data, message: { message_id: id++, chat: { id: o.chat ?? o.from, type: 'private' } } } } as never);
    const ans = sent.find((x) => x.method === 'answerCallbackQuery' && x.body.callback_query_id === qid);
    return ans ? String(ans.body.text ?? '') : undefined;
  };
  return { bridge, sent, message, press };
}
