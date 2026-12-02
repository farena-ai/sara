// T207 group E (docs/CREATING.md, docs/DIAGRAMS.md): the Create place. Creative projects on the board,
// everything she made, overnight batches with a morning pick, thinking boards (mind maps) and writing
// projects, in one place with tabs (web/create.js). Its routes: src/routes/creating.ts; her tools:
// src/creating/tools.ts and code_diagram (src/creating/diagrams.ts). Mermaid diagrams in the chat and the
// Library: web/diagrams.js. Under More in the sidebar, right after the Board.
import { lazyRoutes, type Feature } from './types.ts';

export const creating: Feature = {
  id: 'creating',
  task: 'T207',
  routes: lazyRoutes(['creations', 'batches', 'creative', 'thinking', 'writing-projects'], () => import('../routes/creating.ts'), (m) => m.createCreatingRoutes),
  // Household members keep their own creative projects, thinking boards and writing projects.
  memberRoutes: ['creative', 'thinking', 'writing-projects'],
  tools: ['find_creations', 'make_another', 'overnight_batch', 'creative_project', 'thinking_board', 'writing_project', 'code_diagram'],
  view: { id: 'create', title: 'Create', after: 'board', dialog: 'create', icon: 'sparkle', howto: { at: '#create .cr-foot', append: true, cls: 'cr-howto' } },
};
