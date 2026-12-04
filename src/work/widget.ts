// T212 W6: the website receptionist (src/reception.ts) reads the support desks ticked for the widget.
// Kept apart so the receptionist loads nothing of the desk when no desk exists.
import type { AppContext } from '../chat.ts';
import { supportFor } from './support.ts';

export function supportWidgetPassages(app: AppContext, question: string): string[] {
  try {
    const has = app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'support_desks'").get();
    if (!has) return [];
    return supportFor(app).widgetPassages(question);
  } catch {
    return [];
  }
}
