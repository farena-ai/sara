// T209 D (docs/design/T209_MAIN.md): her tool for the app-wide Simple or Expert switch. Owner only (main.ts
// leaves it out for household members and the demo). It changes only how the owner's own app looks, so it
// runs without a card; the app picks the new level up when the call ends (web/app.js tool_result).
import type { AppContext } from '../chat.ts';
import { setUiLevel, uiLevelOf, UiLevelError } from '../ui-level.ts';
import { ToolError, type Tool } from './types.ts';

export function createUiLevelTool(getApp: () => Pick<AppContext, 'settings' | 'store'>): Tool {
  return {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'app_level',
      description:
        'Simple or Expert for the whole app. "simple": the everyday places only, the developer places (Team, Findings, Evals) and advanced panels hide. "expert": everything shows. "show": says which one is on. Use it when the owner asks to see everything, to tidy the app up, or for "beginner" or "advanced" mode. A project with its own view keeps it.',
      parameters: { type: 'object', properties: { level: { type: 'string', enum: ['simple', 'expert', 'show'] } }, required: ['level'] },
    },
    summarize: (a) => (a.level === 'show' ? 'Simple or Expert: which one is on' : `Switch the app to ${String(a.level ?? '')}`),
    async run(args) {
      const app = getApp();
      if (args.level === 'show') return `The app is on ${uiLevelOf(app, { decide: true }).level}.`;
      try {
        const level = setUiLevel(app, args.level);
        return level === 'expert' ? 'The app now shows everything (Expert). The owner can switch back in the sidebar or Settings → You → Appearance.' : 'The app now shows the everyday places (Simple). The owner can switch back in the sidebar or Settings → You → Appearance.';
      } catch (err) {
        if (err instanceof UiLevelError) throw new ToolError(err.message);
        throw err;
      }
    },
  };
}
