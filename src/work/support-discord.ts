// T212 W6: the Discord bridge's door to the support desks. `false`: the channel is no support channel
// (the bridge goes on as before); a string: her answer to post; undefined: handled quietly (the answer
// waits for the owner's OK on the Work desk).
import type { AppContext } from '../chat.ts';
import { supportFor } from './support.ts';

export async function supportChannelReply(app: AppContext, channelId: string, who: string, text: string): Promise<string | undefined | false> {
  if (app.member || app.demo) return false;
  try {
    const has = app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'support_desks'").get();
    if (!has) return false;
    const s = supportFor(app);
    if (!s.deskForChannel(channelId)) return false;
    return await s.onDiscord(channelId, who, text);
  } catch (err) {
    console.warn(`support desk: ${(err as Error).message}`);
    return undefined;
  }
}
