// Phase 115 (BR1 B3): the step words, shared. The pure part of the step line (a tool name and its
// arguments → "Running the tests…" / "Ran the tests" / an icon key), with no DOM, so the web step
// line (web/steps.js) and the chat apps' progress message (src/bridges/progress.ts) use the same
// verbs in the same six languages. The translate function is passed in.

const TEST_CMD = /(^|[;&|(\s])(npm (run )?(test|check)\b|npm t\b|yarn test|pnpm (run )?test|bun test|node (--\S+ )*--test\b|npx (jest|vitest|mocha)\b|jest\b|vitest\b|pytest\b|python3? -m (pytest|unittest)\b|cargo test\b|go test\b|deno test\b|make (check|test)\b|dotnet test\b)/;

/**
 * The words for one step: [while running, when done, icon]. Known tools read as everyday verbs;
 * others fall back to their plain name (TOOL_NAME in app.js, passed as `named`) or the raw name.
 * `t` translates (the app's t() in the browser, src/i18n.ts tr() on the server).
 */
export function stepWordsWith(t, name, args = {}, named = '') {
  const a = args ?? {};
  const cmd = String(a.command ?? a.url ?? '');
  const act = String(a.action ?? '');
  const pair = (now, done, icon) => [now, done, icon];
  if (/\bwttr\.in\b/i.test(cmd) && (name === 'shell' || name === 'web_fetch')) return pair(t('Checking the weather…'), t('Checked the weather'), 'weather');
  switch (name) {
    case 'shell':
      if (TEST_CMD.test(cmd)) return pair(t('Running the tests…'), t('Ran the tests'), 'flask');
      if (/^\s*git\b/.test(cmd)) return pair(t('Checking the project…'), t('Checked the project'), 'branch');
      if (/\b(npm|pnpm|yarn) (i|install|ci|add)\b|\bpip3? install\b/.test(cmd)) return pair(t('Installing packages…'), t('Installed packages'), 'package');
      if (/\b(npm run build|make\b|tsc\b|cargo build|go build|vite build)/.test(cmd)) return pair(t('Building the project…'), t('Built the project'), 'wrench');
      return pair(t('Running a command…'), t('Ran a command'), 'terminal');
    // T110 (G3): her task list for the job (src/work-plan.ts).
    case 'work_plan':
      if (act === 'set') return pair(t('Writing the task list…'), t('Wrote the task list'), 'todo');
      if (act === 'done') return pair(t('Ticking off a step…'), t('Ticked off a step'), 'todo');
      if (act === 'doing') return pair(t('Starting a step…'), t('Started a step'), 'todo');
      return pair(t('Updating the task list…'), t('Updated the task list'), 'todo');
    case 'todo':
      if (act === 'add') return pair(t('Adding a to-do…'), t('Added a to-do'), 'todo');
      if (act === 'done') return pair(t('Ticking off a to-do…'), t('Ticked off a to-do'), 'todo');
      if (act === 'list') return pair(t('Looking at your to-dos…'), t('Looked at your to-dos'), 'todo');
      return pair(t('Updating your to-dos…'), t('Updated your to-dos'), 'todo');
    case 'remind':
      if (act === 'set') return pair(t('Setting a reminder…'), t('Set a reminder'), 'reminder');
      if (act === 'cancel') return pair(t('Cancelling a reminder…'), t('Cancelled a reminder'), 'reminder');
      return pair(t('Checking your reminders…'), t('Checked your reminders'), 'reminder');
    case 'note':
      if (act === 'save') return pair(t('Saving a note…'), t('Saved a note'), 'note');
      return pair(t('Looking through your notes…'), t('Looked through your notes'), 'note');
    case 'recall':
      return pair(t('Looking back at past chats…'), t('Looked back at past chats'), 'recall');
    case 'web_search':
      return pair(t('Searching the web…'), t('Searched the web'), 'search');
    // Phase 100: other agents (A2A).
    case 'a2a_send':
      return pair(t('Asking {name}…', { name: String(a.peer ?? '') }), t('Asked {name}', { name: String(a.peer ?? '') }), 'globe');
    case 'a2a_reply':
      return pair(t('Answering {name}…', { name: String(a.peer ?? t('the agent')) }), t('Answered the agent'), 'globe');
    case 'a2a_status':
      return pair(t('Checking on a task…'), t('Checked on a task'), 'globe');
    case 'a2a_cancel':
      return pair(t('Canceling a task…'), t('Canceled a task'), 'globe');
    case 'a2a_agents':
      return pair(t('Looking at the agents she can ask…'), t('Looked at the agents she can ask'), 'globe');
    case 'web_fetch':
      return pair(t('Reading a web page…'), t('Read a web page'), 'globe');
    case 'calendar_events':
      return pair(t('Looking at your calendar…'), t('Looked at your calendar'), 'calendar');
    case 'calendar_add':
      return pair(t('Adding to your calendar…'), t('Added to your calendar'), 'calendar');
    case 'read_file':
      return pair(t('Reading a file…'), t('Read a file'), 'file');
    case 'write_file':
      return pair(t('Writing a file…'), t('Wrote a file'), 'file-edit');
    case 'edit_file':
      return pair(t('Editing a file…'), t('Edited a file'), 'file-edit');
    case 'list_dir':
    case 'find_files':
    case 'search':
    case 'code_map':
    case 'code_find':
    case 'code_refs':
    case 'code_deps':
      return pair(t('Looking through the files…'), t('Looked through the files'), 'files');
    case 'home_status':
      return pair(t('Checking your home…'), t('Checked your home'), 'home');
    case 'home_control':
      return pair(t('Changing something at home…'), t('Changed something at home'), 'home');
    case 'spotify_search':
    case 'spotify_now_playing':
    case 'spotify_my_playlists':
    case 'spotify_top':
    case 'spotify_devices':
      return pair(t('Looking on Spotify…'), t('Looked on Spotify'), 'music');
    case 'spotify_playlist_create':
    case 'spotify_playlist_add':
      return pair(t('Changing a playlist…'), t('Changed a playlist'), 'music');
    case 'spotify_playback':
      return pair(t('Changing the music…'), t('Changed the music'), 'play');
    case 'take_photo':
      return pair(t('Making a picture…'), t('Made a picture'), 'photo');
    case 'share_photo':
      return pair(t('Picking a picture…'), t('Sent a picture'), 'photo');
    case 'moments':
      return pair(t('Looking through your moments…'), t('Looked through your moments'), 'moments');
    case 'start_job':
      return pair(t('Starting a background task…'), t('Started a background task'), 'job');
    case 'job_status':
      return pair(t('Checking a background task…'), t('Checked a background task'), 'job');
    case 'job_input':
      return pair(t('Typing into a background task…'), t('Typed into a background task'), 'job');
    case 'gmail_search':
    case 'gmail_read':
    case 'gmail_thread':
    case 'gmail_needs_answer':
      return pair(t('Checking your email…'), t('Checked your email'), 'mail');
    case 'gmail_draft':
      return pair(t('Writing an email draft…'), t('Wrote an email draft'), 'mail');
    case 'gmail_send':
      return pair(t('Sending an email…'), t('Sent an email'), 'mail');
    case 'git':
      return pair(t('Checking the project…'), t('Checked the project'), 'branch');
    case 'git_commit':
      return pair(t('Saving a checkpoint…'), t('Saved a checkpoint'), 'branch');
    case 'git_push':
      return pair(t('Sending work to GitHub…'), t('Sent work to GitHub'), 'branch');
    case 'library':
      return pair(t('Reading your documents…'), t('Read your documents'), 'book');
    // Phase 96: her skills (how-tos she follows).
    case 'skill_use':
      return pair(t('Opening a skill…'), t('Used skill: {name}', { name: String(a.name ?? '') }), 'book');
    case 'skill_read':
      return pair(t('Reading a skill file…'), t('Read a skill file'), 'book');
    case 'skill_find':
      return pair(t('Looking for a skill…'), t('Looked for a skill'), 'search');
    case 'skill_run':
      return pair(t('Running a small program from a skill…'), t('Ran a small program from a skill'), 'terminal');
    // 3.0.3: saves need no OK by default, so the step names the skill (with Open and Undo on the step).
    case 'skill_save':
    case 'recipe_save':
      return a.name || a.title ? pair(t('Saving a skill…'), t('Saved skill: {name}', { name: String(a.name ?? a.title).slice(0, 64) }), 'book') : pair(t('Saving a skill…'), t('Saved a skill'), 'book');
    case 'skill_update':
      return a.name ? pair(t('Changing a skill…'), t('Changed skill: {name}', { name: String(a.name).slice(0, 64) }), 'book') : pair(t('Changing a skill…'), t('Changed a skill'), 'book');
    case 'settings_guide':
      return pair(t('Looking up how the app works…'), t('Looked up how the app works'), 'help');
    // 3.3.0 (ezplain): settings by asking (the card under the reply has Undo).
    case 'change_setting':
      return pair(t('Changing a setting…'), t('Changed a setting'), 'sliders');
    // Phase 115: a file she shares into the chat.
    case 'send_file':
      return pair(t('Sharing a file…'), t('Shared a file'), 'file');
    // T91: a document, page or spreadsheet she made (the step's details say which and how big).
    case 'make_document':
      if (a.basedOn !== undefined && a.content === undefined && a.sheets === undefined && a.slides === undefined) return pair(t('Reading a document she made…'), t('Read a document she made'), 'file');
      return pair(t('Making a document…'), t('Made a document'), 'file');
    case 'preview_start':
      return pair(t('Starting a preview…'), t('Started a preview'), 'monitor');
    default:
      if (/^browser_/.test(name)) return pair(t('Using her test browser…'), t('Used her test browser'), 'compass');
      return [t('Using {tool}…', { tool: named || name }), t('Used {tool}', { tool: named || name }), 'tool'];
  }
}

/**
 * A command the person stopped (Stop the command): the server marks it with an error status and
 * opens its output with "<who> stopped this command before it finished." (src/chat.ts). Such a
 * step reads "Stopped", not "Didn't work".
 */
export function stoppedByPerson(x) {
  return Boolean(x && x.status === 'error' && (x.stopped === true || /^[^\n]{1,80} stopped this command before it finished\./.test(String(x.output ?? ''))));
}

/**
 * T91: make_document's own words ("Made “T” as a web page (T.html, 14 KB), document #1.") as one line:
 * title, kind, size and number; before the result (or without one): the title and format she asked for.
 */
export function madeLine(step) {
  const out = String(step.output ?? '');
  const m = /Made [“"](.+?)[”"] as an? ([^(]+?) \((?:[^()]*?, )?([\d.,]+\s?[KMG]?B)\), document #(\d+)/.exec(out);
  if (m) return `${m[1]} · ${m[2]} · ${m[3]} · #${m[4]}`;
  const a = step.args ?? {};
  const title = String(a.title ?? '').trim();
  const format = String(a.format ?? '').trim();
  return title || format ? [title, format].filter(Boolean).join(' · ') : '';
}
/** T91: when a make_document step came back with nothing, the start of what she wrote into it. */
export function madeExcerpt(step) {
  const text = String(step.args?.content ?? '').replace(/<[^>]{0,200}>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? `${text.slice(0, 200)}${text.length > 200 ? '…' : ''}` : '';
}
