// T205: Settings → Discord → Servers (the editor itself is web/place-setup.js, shared with Telegram groups).
import { t } from './naming.js';
import { placeEditor } from './place-setup.js';

let editor;
const ed = () =>
  (editor ??= placeEditor({
    kind: 'discord',
    list: '#dc-server-list',
    empty: '#dc-server-empty',
    invite: '#dc-invite',
    inviteNone: '#dc-invite-none',
    words: {
      everyone: t('Answer @everyone and @here'),
      fallbackName: (id) => t('Server {id}', { id: id.slice(-4) }),
      emptyRunning: t('Her bot isn’t in any server yet. Use the link above to add it to one.'),
      emptyOff: t('Connect the bot to see the servers it is in.'),
    },
  }));

/** The list to save (servers with their own setup only). */
export const collectServers = () => ed().collect();

/** Fills the Servers card from GET /bridges/discord (guilds she is in, saved setups, the invite link). */
export function renderServers(dc) {
  void ed().render(dc, dc.guilds, dc.servers);
}
