// T206: Settings → Telegram → Groups: each group she is in can get its own setup, like Discord servers
// (the editor is web/place-setup.js). Telegram can't list a bot's groups, so the list is the groups she
// has been in (her rooms) plus the saved setups.
import { t } from './naming.js';
import { placeEditor } from './place-setup.js';

let editor;
const ed = () =>
  (editor ??= placeEditor({
    kind: 'telegram',
    list: '#tg-group-list',
    empty: '#tg-group-empty',
    invite: '#tg-invite',
    inviteNone: '#tg-invite-none',
    words: {
      everyone: t('Answer @all and @everyone'),
      fallbackName: (id) => t('Group {id}', { id: id.slice(-4) }),
      emptyRunning: t('No groups yet. Add her to one with the link above; it shows up here once she has talked there.'),
      emptyOff: t('Connect the bot to add her to groups.'),
    },
  }));

/** The list to save (groups with their own setup only). */
export const collectGroups = () => ed().collect();

/** Fills the Groups card from GET /bridges/telegram (groups she has been in, saved setups, the add-to-group link). */
export function renderGroups(tg) {
  void ed().render(tg, tg.seenGroups, tg.groups);
}
