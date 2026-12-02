// T207 item 25 (owner, 2026-12-02): two-way sync between the Planner's to-dos and Todoist, Notion,
// Obsidian and Linear (src/todo-sync.ts, src/todo-sync-services.ts, src/routes/todo-sync.ts,
// src/tools/todo-sync.ts, web/todo-sync.js). Owner only: no member routes. Keys in the vault; the
// state (links, choices) in the planner's database, so nothing here is a setting.
import { lazyRoutes, type Feature } from './types.ts';

export const todoSync: Feature = {
  id: 'todo-sync',
  task: 'T207',
  routes: lazyRoutes(['todo-sync'], () => import('../routes/todo-sync.ts'), (m) => m.createTodoSyncRoutes),
  tools: ['todo_sync'],
  pages: [
    { id: 'co-todoist', mark: 'Td', keywords: ['todoist', 'to-do sync', 'todo sync', 'tasks sync', 'sync to-dos', 'two-way sync'] },
    { id: 'co-notion', mark: 'No', keywords: ['notion', 'notion database', 'to-do sync', 'tasks sync', 'sync to-dos'] },
    { id: 'co-obsidian', mark: 'Ob', keywords: ['obsidian', 'vault', 'markdown tasks', 'checkboxes', 'to-do sync', 'sync to-dos'] },
    { id: 'co-linear', mark: 'Li', keywords: ['linear', 'issues', 'assigned issues', 'to-do sync', 'sync to-dos'] },
  ],
};
