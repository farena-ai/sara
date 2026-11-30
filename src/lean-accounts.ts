// T157 (roadmap B2): the short tool list (src/lean.ts) for tools that only exist once an account is
// connected (mail, calendar, Home Assistant, GitHub). Measured with fake, local accounts
// (scripts/eval-tools.ts --accounts): with the tool in the list a model picked it every time, without
// it about one time in five, and the list missed half of the everyday asks ("Did Jordan email me
// back", "Am I free on Friday", "Set the heating to 20"). These words only matter where the account is
// connected: a family with no tools adds nothing. All text is folded (lower case, no accents).

/** More words per family (added to FAMILY_WORDS in src/lean.ts). */
export const ACCOUNT_FAMILY_WORDS: Readonly<Record<string, readonly string[]>> = {
  google: [
    // mail
    'mail', 'mails', 'emailed', 'emailing', 'sent me', 'wrote me', 'wrote back', 'write back', 'reply', 'replied', 'newsletter', 'newsletters', 'mailing list', 'unsubscribe',
    'waiting on an answer', 'waiting for an answer', 'waiting for my answer', 'waiting on a reply', 'waiting for a reply', 'waiting on me',
    'correos', 'e mails', 'courriels', 'boite mail', 'mail di', 'email da', 'e mail da',
    // calendar
    'am i free', 'free on', 'busy', 'my schedule', 'appointment', 'appointments', 'meeting', 'meetings',
    'cita', 'citas', 'reunion', 'rendez vous', 'reunion de', 'termin', 'termine', 'besprechung', 'compromisso', 'reuniao', 'appuntamento', 'riunione',
  ],
  home: [
    'heating', 'heater', 'the heat', 'degrees', 'how warm', 'how cold', 'temperature in', 'garage', 'scene', 'blinds', 'the door',
    'calefaccion', 'grados', 'chauffage', 'degres', 'heizung', 'grad', 'aquecimento', 'graus', 'riscaldamento', 'gradi',
  ],
  github: ['bug report', 'file a bug', 'report a bug', 'open a bug', 'log a bug', 'new bug'],
};

/**
 * T165: everyday asks the word lists can't hold, as shapes (folded text, apostrophes are spaces): someone
 * sending or writing something ("has the school sent anything", "hat mir die Bank geschrieben"),
 * answering someone's message ("reply to Maria's note", "get back to Ben"), someone waiting on an
 * answer ("is anyone still waiting to hear back", "who haven't I answered", "kept someone waiting"),
 * a whole exchange ("the back and forth"). Six languages. Only matter where mail is connected.
 */
export const ACCOUNT_FAMILY_SHAPES: Readonly<Record<string, readonly RegExp[]>> = {
  google: [
    // Someone sent / wrote something: a question about what arrived.
    /\b(has|have|did|didn t|hasn t|haven t) (?!you |i )(\S+ ){0,3}\S+ (sent|send|written|write|emailed|forwarded|replied|answered|gotten back|got back|gotten in touch|been in touch)\b/,
    /\b(sent|send|written|wrote) (me |us )?(anything|something)\b/,
    /\b(anything|something|word|news|a reply|an answer) (new |yet |back )?from (my|the|our|\S+ s)\b/,
    /\b(heard back|hear back|heard from|hear from)\b/,
    // Answering someone's message.
    /\b(answer|reply to|respond to|get back to|write back to)( \S+){0,3} (message|messages|note|email|mail|text|question|request|invite|invitation)\b/,
    /\b(answer|reply to|respond to|get back to|write back to) \S+ s (message|note|email|mail|text|question|request)\b/,
    /^(reply to|respond to|get back to|write back to) \S+/,
    // Someone waiting on an answer from the owner.
    /\b(left|leave|leaving|kept|keep|keeping)( \S+){1,2} (hanging|waiting)\b/,
    /\b(waiting|wait) to hear back\b/,
    /\b(haven t|have not|didn t|did not|forgot to|never|not yet)( i| we)? (answer|answered|reply|replied|respond|responded|got back|get back|gotten back|written back|wrote back)\b/,
    /\bowe( \S+){1,2} (a |an )?(reply|answer|response|email|mail)\b/,
    /\b(back and forth|email thread|mail thread|the thread with)\b/,
    // es / fr / de / pt / it: "did X write to me", "has X answered", "answer X's message".
    /\b(me (ha|han) (escrito|enviado|mandado|contestado|respondido)|m a (ecrit|envoye|repondu)|m ont (ecrit|envoye|repondu)|(hat|haben) (mir|uns)( \S+){0,6} (geschrieben|geantwortet|geschickt)|(hat|haben) sich( \S+){0,7} gemeldet|me (escreveu|mandou|enviou|respondeu)|mi (ha|hanno) (scritto|mandato|inviato|risposto))\b/,
    /\b(contesta|responde|reponds|antworte|responda|rispondi)( a| au| auf| an)?( \S+){0,3} (mensaje|correo|message|mail|nachricht|mensagem|messaggio)\b/,
  ],
};

/** T165: when something on the calendar is ("when is my next haircut", "how long until my lesson"): the calendar's tools. */
export const CALENDAR_WHEN = /\b(when (is|s|are|was|were) (my|our|the) (next|last|upcoming)|when do (i|we) (have|see|meet)|when am i (seeing|meeting|due)|how long (until|till|before) (my|our|the)|my next (appointment|visit|session|class|lesson|shift|flight|trip|meeting|check ?up|cut|haircut)|cuando es mi proxim[oa]|cuando tengo|quand est mon prochain|quand ai je|wann ist mein naechster|wann ist mein nachster|wann ist meine nachste|wann habe ich|quando e (o )?meu proximo|quando tenho|quando e il mio prossimo|quando ho)\b/;

/** A day or a time in the message: the calendar is the likely place (six languages). */
export const CALENDAR_TIME = /\b(today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|next week|this week|next month|\d{1,2} ?(am|pm)|\d{1,2}:\d{2}|the \d{1,2}(st|nd|rd|th)|hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|aujourd hui|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|heute|morgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|\d{1,2} uhr|hoje|amanha|segunda feira|terca feira|quarta feira|quinta feira|sexta feira|oggi|domani|lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica)\b/;

/** The calendar tools a day or time brings in, when they are connected. */
export const CALENDAR_ON_TIME = ['calendar_events', 'calendar_add'] as const;

/** Writing someone an email (reply, send, forward): the draft and send tools rank first in the mail family. */
const MAIL_WRITE = /^(email|e mail|mail)\b|\b(reply|respond|answer|write|draft|forward|send|get back to|email (\S+ ){1,3}(that|saying)|escribe|escribele|envia|enviale|responde|respondele|ecris|envoie|reponds|schreib|schreibe|antworte|schick|schicke|escreva|envie|responda|mande|scrivi|manda|rispondi|invia)\b/;
/** Tidying mail in bulk: the organize tools rank first. */
const MAIL_TIDY = /\b(archive|archiving|label|labels|trash|clean up|clear out|tidy|declutter|mark (them |it |all |these |those )?(as )?read|delete (the|all|these|those|every)|archiva|archivar|archiver|archivieren|arquivar|archiviare|limpia|nettoie|aufraumen|limpa|pulisci)\b/;

/**
 * T165: with two or more mailboxes both the gmail_* and the mail_* copy of a tool exist; only one may
 * take a place. mail_* works on every mailbox (without `account`: the default mailbox; its search
 * reads all of them), so it is the one, unless the message names Gmail: then gmail_*.
 */
export function mailCopyToDrop(names: readonly string[], foldedText: string): Set<string> {
  const have = new Set(names);
  const keep = /\b(gmail|googlemail|google mail)\b/.test(foldedText) ? 'gmail' : 'mail';
  const drop = keep === 'gmail' ? 'mail' : 'gmail';
  const out = new Set<string>();
  for (const n of names) {
    const m = /^(gmail|mail)_(.+)$/.exec(n);
    if (m && m[1] === drop && have.has(`${keep}_${m[2]}`)) out.add(n);
  }
  return out;
}

/** Extra score for a member of an account family from what the message asks (0 when nothing applies). */
export function accountIntentBoost(name: string, foldedText: string): number {
  // Where mail and calendar work starts (the other tools need an id from these): never pushed out by the rest of the family.
  const entry = /^(gmail|mail)_(search|needs_answer)$|^calendar_events$/.test(name) ? 6 : 0;
  if (/_(draft|send)$/.test(name) && /^(gmail|mail)_/.test(name) && MAIL_WRITE.test(foldedText)) return 12;
  if (/_organize$/.test(name) && /^(gmail|mail)_/.test(name) && MAIL_TIDY.test(foldedText)) return 12;
  return entry;
}
