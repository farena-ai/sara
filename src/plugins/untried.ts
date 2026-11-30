// T119 (G14): the chat apps that come with Sara, pass every bridge test with stand-in servers, and have
// not yet had one real two-way chat on the real service. They are in the list like the others (off
// until added, nothing turned on for anyone); their card says "Not yet tried for real". Take an id out
// once the owner's own try passed (docs/ops/G14_OWNER_TRY.md).
export const NOT_YET_TRIED: ReadonlySet<string> = new Set(['slack', 'teams', 'mattermost', 'googlechat']);
