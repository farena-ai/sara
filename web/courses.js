// T212 J (W10, docs/LEARNING.md "Courses"): courses and study plans in Library → Study. From any topic
// and the time the person has, she writes short lessons in modules on dates that fit; each module's
// quiz becomes a study set (spaced repetition, like every other set). Server values are set as text.
// src/routes/study.ts (/api/study/courses).
import { t } from './naming.js';
import { acts, api, btn, card, el, field, inp, pick, run, status } from './work2-kit.js';

let open = null;

const dayText = (d) => {
  try {
    return new Date(`${d}T12:00:00Z`).toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  } catch {
    return d;
  }
};

function makeForm(box, line, redraw) {
  const det = el('details', 'desk-orig');
  det.append(el('summary', '', t('New course')));
  const topic = inp('text', '', t('Topic'));
  topic.placeholder = t('For example: sourdough bread, Spanish for travel, chess openings');
  const level = pick([['new', t('New to it')], ['some', t('Know a little')], ['advanced', t('Already good at it')]], 'new', t('Level'));
  const goal = inp('text', '', t('Goal'));
  const weeks = inp('number', 4, t('Weeks'));
  const per = inp('number', 3, t('Sessions a week'));
  const mins = inp('number', 30, t('Minutes a session'));
  det.append(
    field(t('Topic'), topic),
    field(t('Level'), level),
    field(t('Goal'), goal, t('Optional. What you want to be able to do at the end, like "bake a loaf on my own".')),
    field(t('Weeks'), weeks, t('How long the course runs, 1 to 26 weeks.')),
    field(t('Sessions a week'), per, t('How many lessons a week, 1 to 7. They are spread over the week.')),
    field(t('Minutes a session'), mins, t('How long each lesson should take, 10 to 180 minutes.')),
  );
  const go = btn(t('Make the course'), 'small', async () => {
    go.disabled = true;
    line.textContent = t('Writing the course… (one model call)');
    const r = await run(line, () => api('/study/courses', { method: 'POST', body: { topic: topic.value, level: level.value, goal: goal.value, weeks: Number(weeks.value), perWeek: Number(per.value), minutes: Number(mins.value) } }));
    go.disabled = false;
    if (r) {
      open = r.course.id;
      line.textContent = '';
      await redraw();
    }
  });
  det.append(acts(go));
  box.append(det);
}

function courseView(box, c, line, redraw, studySet) {
  box.append(el('h4', '', c.title), el('p', 'muted small', t('{lessons} · {weeks}, {per} a week, {min} minutes', { lessons: c.lessons.length === 1 ? t('{done} of 1 lesson done', { done: c.done }) : t('{done} of {n} lessons done', { done: c.done, n: c.lessons.length }), weeks: c.weeks === 1 ? t('1 week') : t('{n} weeks', { n: c.weeks }), per: c.perWeek, min: c.minutes })));
  if (c.made === 'local') box.append(el('p', 'small', t('No model answered, so this is a plain outline. Ask her in chat to teach each lesson.')));
  box.append(
    acts(
      btn(t('Back'), 'ghost small', () => ((open = null), void redraw())),
      c.behind > 1 ? btn(t('Catch up from today'), 'ghost small', async () => {
        if (await run(line, () => api(`/study/courses/${c.id}/catch-up`, { method: 'POST', body: {} }))) await redraw();
      }) : null,
      btn(t('Remove'), 'ghost small', async () => {
        if (await run(line, () => api(`/study/courses/${c.id}`, { method: 'DELETE' }))) {
          open = null;
          await redraw();
        }
      }),
    ),
  );
  c.modules.forEach((m, mi) => {
    const sec = el('div', 'desk-item');
    sec.append(el('strong', '', `${mi + 1}. ${m.title}`));
    sec.append(
      acts(
        m.setId
          ? btn(t('Study the quiz'), 'small', () => studySet(m.setId))
          : btn(t('Make the quiz'), 'ghost small', async () => {
              line.textContent = t('Making cards… (one model call)');
              const r = await run(line, () => api(`/study/courses/${c.id}/quiz`, { method: 'POST', body: { module: mi } }));
              if (r) {
                line.textContent = '';
                await redraw();
              }
            }),
      ),
    );
    for (const l of c.lessons.filter((x) => x.module === mi)) {
      const d = el('details', 'desk-orig');
      const s = el('summary', l.doneAt ? 'w2-done' : '', `${dayText(l.due)} · ${l.title}`);
      d.append(s);
      if (l.goals.length) {
        const ul = el('ul');
        for (const g of l.goals) ul.append(el('li', '', g));
        d.append(ul);
      }
      if (l.body) d.append(el('p', 'w2-lesson', l.body));
      if (l.practice) d.append(el('p', 'small', `${t('Practice')}: ${l.practice}`));
      d.append(
        acts(
          btn(l.doneAt ? t('Not done') : t('Done'), l.doneAt ? 'ghost small' : 'small', async () => {
            if (await run(line, () => api(`/study/courses/lessons/${l.id}/${l.doneAt ? 'undo' : 'done'}`, { method: 'POST', body: {} }))) await redraw();
          }),
        ),
      );
      sec.append(d);
    }
    box.append(sec);
  });
}

/** The Courses part of the Study page. `studySet(id)` opens a study set. */
export function coursesBox(studySet) {
  const box = card(t('Courses and study plans'), t('Pick any topic and how much time you have. She writes short lessons on dates that fit, and each part gets a quiz that comes back by spaced repetition.'));
  box.id = 'sy-courses';
  const body = el('div', 'desk-body');
  const line = status(box);
  box.append(body);
  const redraw = async () => {
    body.replaceChildren();
    const r = await run(line, () => api('/study/courses'));
    if (!r) return;
    const c = open ? r.courses.find((x) => x.id === open) : null;
    if (c) return courseView(body, c, line, redraw, studySet);
    open = null;
    if (r.today.length) {
      const due = el('div', 'desk-item');
      due.append(el('strong', '', t('Lessons for today')));
      for (const x of r.today) due.append(el('p', 'small', `${x.lesson.title} · ${x.course}`));
      body.append(due);
    }
    for (const x of r.courses) {
      const row = el('div', 'desk-item');
      row.append(el('strong', '', x.title), el('p', 'muted small', (x.lessons.length === 1 ? t('{done} of 1 lesson done', { done: x.done }) : t('{done} of {n} lessons done', { done: x.done, n: x.lessons.length })) + (x.next ? ` · ${t('Next')}: ${x.next.title} (${dayText(x.next.due)})` : '')));
      row.append(acts(btn(t('Open'), 'ghost small', () => ((open = x.id), void redraw()))));
      body.append(row);
    }
    makeForm(body, line, redraw);
  };
  void redraw();
  return box;
}
