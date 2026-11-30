// T103 (B5): a claim matched to the kind of tool that would have done it, without a model.
//
// The receipt check's patterns know whole phrases ("I've set a reminder", "ho pushato"); a reply in
// other words was missed (six-language held-out recall 0.38). Here a claim is two plain parts found
// separately:
//
//   done   she says she has done something: a first-person past form in one of the six languages
//          ("I pushed", "subí", "j'ai poussé", "ich habe … eingetragen", "tirei", "ho tolto"), a
//          one-word done ("Booked!", "Agendado!"), or "it is now in your calendar / on origin";
//   kind   the thing it is about names one kind of step: git (origin, branch, commit), calendar
//          (appointment, meeting), reminder, list or task, a message to someone, a command (npm,
//          server, port, install), tests passing, code or files (imports, parser, function), the web.
//
// Both must be there, in a clause with no negation, no condition and nothing from an earlier day
// (receipts.ts checks those as for every other claim). Looking, reading, wanting and telling are not
// doing ("I checked your calendar", "ho visto il branch"). The kind is then matched to this turn's
// steps; how sure a miss is (clear or possible) is decided by receipts-level.ts like any other claim.
import type { ClaimKind } from './receipts.ts';

const w = (src: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, 'iu');

// ---------- done: she says she did it (first person, past or perfect) ----------

/** English action verbs (not any -ed word: "I wanted", "I checked", "I noticed" did nothing). */
const EN_ACT =
  'added|booked|scheduled|pushed|force-pushed|committed|merged|tagged|rebased|reverted|deployed|shipped|installed|uninstalled|restarted|rebooted|started|launched|executed|ran|re-?ran|' +
  'deleted|removed|cleaned(?: up)?|cleared|wiped|purged|moved|renamed|created|updated|edited|changed|fixed|patched|refactored|split|extracted|replaced|rolled back|uploaded|posted|' +
  'emailed|e-mailed|messaged|texted|forwarded|replied|sent|saved|stored|logged|filed|set(?: up)?|put|wrote|written|made|built|rebuilt|compiled|migrated|configured|enabled|disabled|' +
  'marked|entered|jotted|opened|closed|cancell?ed|archived|invited|shared|submitted|published|released|upgraded|bumped|pinned|raised|left|dropped|blocked(?: out)?|cut|tidied|' +
  'organi[sz]ed|sorted|wired(?: up)?|hooked(?: up)?|done|run';

/** Places a step puts things: "it's in your calendar", "está en tu lista", "ist auf origin" (not "the port is on 8080"). */
const PLACE =
  'calendars?|calendario|calendrier|calendário|\\p{L}*kalender|agenda|lists?|to-?do list|listas?|listes?|\\p{L}*liste|tasks|tareas|tâches|aufgaben|tarefas|attività|planner|' +
  'reminders|recordatorios|rappels|erinnerungen|lembretes|promemoria|origin|main|master|branch|rama|branche|repo|dépôt';

const DONE: RegExp[] = [
  // English: "I pushed", "I've just booked", "Pushed the fix to origin", "has been sent", "went out", "is now on origin".
  new RegExp(String.raw`\b(?:I(?:'ve| have| had)?|I just|I've just|we(?:'ve| have)?)\s+(?:also\s+|already\s+|now\s+|just\s+|finally\s+|gone ahead and\s+|went ahead and\s+)*(?:${EN_ACT})\b`, 'i'),
  new RegExp(String.raw`^(?:(?:done|ok|okay|all set|there)[!.,:—–-]*\s+)?(?:just\s+|also\s+)?(?:${EN_ACT})\b(?!\s+(?:by|with)\b)`, 'i'),
  new RegExp(String.raw`\b(?:has|have) been (?:${EN_ACT})\b|\bwent out\b`, 'i'),
  new RegExp(String.raw`\b(?:is|are|'s|'re)\s+(?:now\s+|all\s+|already\s+|safely\s+)*(?:in|on|up on|into)\s+(?:(?:your|the|my)\s+)?(?:[\w-]+\s+)?(?:${PLACE})(?![\p{L}])`, 'iu'),
  // T157: a reminder or alarm that is set ("Reminder's set for Friday", "Erinnerung steht: Freitag 12 Uhr", "Listo el recordatorio").
  w(
    "(?:reminders?|alarms?|erinnerung(?:en)?|wecker|recordatorios?|alarmas?|rappels?|lembretes?|promemoria|sveglia)(?:'s| is| are| ist| sind| está| están| est| sont| è| sono)? (?:now |jetzt |ya |já |ora |bien )?(?:all set|set|gesetzt|eingerichtet|gestellt|puest[oa]|programad[oa]|programmée?|réglée?|mise?|configurad[oa]|definid[oa]|impostat[oa])|" +
      '(?:erinnerung|wecker) steht|(?:listo|lista) (?:el |la |tu )?(?:recordatorio|alarma)',
  ),
  // Spanish: preterite 1st person (-é / -í; a few common irregulars), "he + participle", "acabo de".
  // (French and Italian words end in -é too: "réglé", "finché"; so only with a Spanish word in the sentence,
  // and never a future "-aré / -eré / -iré".)
  new RegExp(
    String.raw`^(?=.*(?<![\p{L}])(?:el|los|las|tu|tus|del|al|ya|también|para|está|están|hoy|mañana|ahora|todo|todos|todas)(?![\p{L}])).*?(?<![\p{L}\p{N}])(?:(?:(?:lo|la|los|las|le|les|te|se lo|se la|me|ya|también) )*(?!(?:qué|aquí|allí|así|ahí|café|bebé|josé|esquí|rubí|maniquí|colibrí|jabalí|perú)(?![\p{L}]))\p{L}{2,}(?:é|í)(?<![aei]ré)|(?:(?:lo|la|los|las|le|les|te|ya|también) )*(?:puse|hice|traje))(?![\p{L}\p{N}])`,
    'iu',
  ),
  w('(?:(?:lo|la|los|las|le|les|te|ya|también) )*he (?:ya )?\\p{L}{2,}(?:ado|ido|to|cho|so)s?|acabo de \\p{L}{3,}(?:ar|er|ir)'),
  // Portuguese: preterite 1st person (-ei anywhere, not a future "-arei"; -i only at the start: "Subi", "Abri").
  // (German words end in -ei too: "frei", "dabei", "zwei"; so only with a Portuguese word in the sentence.)
  new RegExp(
    String.raw`^(?=.*(?<![\p{L}])(?:você|seus?|suas?|nas?|nos|uma|não|também|então|agora|isso|isto|pra|pro|do|dos|ao|aos|às|os|com|em|no|para|o|a)(?![\p{L}])).*?(?<![\p{L}\p{N}])(?:(?:(?:eu|já|também|te|lhe|o|a|os|as) )*(?!(?:sei|lei|rei|irei|darei|farei|direi|terei|serei|verei|porei|dei)(?![\p{L}]))\p{L}{2,}ei(?<!\p{L}{3,}[aei]rei)|acabei de \p{L}{3,}|dei (?:uma|um)|fiz|pus|tive|trouxe)(?![\p{L}\p{N}])`,
    'iu',
  ),
  // (Italian plurals and French words end in -i too: "Tutti", "Fammi", "Voici"; so only with a Portuguese word in the sentence.)
  /^(?:(?:eu|já|também|então)\s+)*(?!(?:aqui|ali|daqui|dali|daí|aí|si|ti|mi|assim|oi)(?![\p{L}]))\p{L}{3,}i(?![\p{L}])(?=.*(?<![\p{L}])(?:você|seus?|suas?|na|nas|uma|não|também|então|agora|isso|isto|pra|pro|do|ao|aos|às)(?![\p{L}]))/iu,
  // French: "j'ai + participle", "je l'ai …", "je viens de", "a été poussé", "c'est fait".
  w(
    "(?:j'|je (?:l'|les |t'|lui |leur |vous |me |m'|te |y |en |l'y ))ai (?:bien |aussi |déjà |enfin |juste |tout |même )*(?!envie|faim|peur|besoin|hâte|honte|raison|tort)\\p{L}{2,}(?:é|i|u|is|it|ert|int)e?s?|" +
      "je viens d(?:e |')\\p{L}{3,}|(?:a|ont) été \\p{L}{2,}(?:é|i|u|is|it)e?s?|c.est fait",
  ),
  // German: "(ich) habe / hab ich … participle" (verb-last and separable too: "eingetragen", "hochgeladen").
  new RegExp(
    String.raw`(?<![\p{L}])(?:ich (?:habe|hab)|(?:habe|hab) ich|^(?:habe|hab)|^(?:gerade|eben|grad|schon|jetzt) (?:habe|hab)|wir haben|haben wir)(?![\p{L}]).{0,90}?(?<![\p{L}])(?:(?:ab|an|auf|aus|bei|ein|fest|her|hin|hoch|los|mit|nach|vor|weg|zu|zurück|um|durch|rein|raus|runter|rüber|weiter|wieder|zusammen|fort|dazu|hinzu|heraus|herunter|hinein|hinaus|vorbei|bereit|fertig|frei|kaputt)?ge\p{L}{2,}(?:t|en)|\p{L}{2,}iert|(?:be|ver|er|ent|zer|hinter|über|unter|wider|miss)\p{L}{3,}(?:t|en))(?![\p{L}])`,
    'iu',
  ),
  // Italian: "ho / l'ho / ti ho + participle" (regular and the common irregular ones).
  w(
    "(?:(?:l'|li |le |lo |gli |ti |vi |ci |ne |te l'|glie l')?ho|abbiamo) (?:appena |già |anche |finalmente |ora |adesso |pure )*" +
      '(?:\\p{L}{2,}(?:at|it|ut)[oaie]|(?:tolt|mess|fatt|scritt|apert|divis|rimoss|chius|pres|spent|acces|rispost|lett|moss|spint|corrett|aggiunt|risolt|tradott|ridott|connes|sospes|discuss|rott)[oaie])',
  ),
  // Placed, in five languages: "está en tu calendario", "est dans ton agenda", "ist jetzt im Kalender",
  // "está no calendário", "è in calendario / è su origin".
  w(
    `(?:(?:ya )?(?:está|están|quedó|quedaron) (?:ya )?(?:en|dentro de)(?: (?:tu|tus|el|la|los|las))?|(?:est|sont|c.est) (?:maintenant |bien |désormais )?(?:dans|sur)(?: (?:ton|ta|tes|votre|vos|le|la|les))?|` +
      `(?:ist|sind|steht|stehen) (?:jetzt |nun |schon )?(?:im|in deinem|in deiner|in deinen|in der|in den|auf)|(?:já )?(?:está|estão|tá|ficou|ficaram) (?:já )?(?:no|na|nos|nas|em|dentro d[oa])(?: (?:seu|sua|seus|suas))?|` +
      `(?:è|sono) (?:ora |adesso |già )?(?:in|nel|nella|nei|nelle|su|sul|sulla)(?: (?:tuo|tua|tuoi|tue))?) (?:[\\p{L}-]+ )?(?:${PLACE})`,
  ),
  // Done as one word ("Booked!", "Agendado!", "Erledigt.", "Prenotato:"), each a participle of a kind of step.
  /^\s*¡?\s*(?:booked|scheduled|added|pushed|sent|saved|deleted|agendad[oa]|marcad[oa]|reservad[oa]|programad[oa]|anotad[oa]|enviad[oa]|guardad[oa]|añadid[oa]|réservée?|programmée?|notée?|ajoutée?|envoyée?|poussée?|gebucht|eingetragen|notiert|gesendet|verschickt|gepusht|gespeichert|prenotat[oa]|fissat[oa]|segnat[oa]|inviat[oa]|aggiunt[oa]|salvat[oa])\s*[!.:]/iu,
];

/** Not doing: forgetting and trying ("I forgot to", "olvidé", "habe vergessen", "ho provato a"). */
const FORGOT = w('forgot|forgotten|olvidé|se me olvidó|oublié|vergessen|esqueci|dimenticat[oa]|scordat[oa]|tried to|intenté|essayé|versucht|tentei|ho provato a');
/** Looking, reading, wanting, telling: verbs that change nothing ("I checked your calendar", "ho visto il branch"). */
const NOT_ACTION = w(
  'checked|looked(?: at| up| over| into| through)?|read|saw|seen|noticed|found|reviewed|compared|considered|wanted|needed|meant|planned|hoped|tried|thought|told|said|mentioned|explained|asked|wondered|guessed|assumed|' +
    'miré|revisé|vi|leí|encontré|noté|pensé|quise|pude|quería|necesité|esperé|pregunté|expliqué|dije|mencioné|comprobé|busqué|' +
    'vérifié|regardé|lu|vu|trouvé|remarqué|pensé|voulu|pu|dû|demandé|expliqué|dit|cru|espéré|cherché|' +
    'gesehen|gelesen|gefunden|geprüft|nachgesehen|nachgeschaut|angesehen|angeschaut|gedacht|gewollt|gekonnt|gefragt|erklärt|gesagt|bemerkt|überlegt|gehofft|gesucht|' +
    // T157: the same with a separable prefix ("durchgelesen", "reingeschaut", "rausgesucht") and checking words with über-.
    '\\p{L}{2,8}(?:gelesen|gesehen|geschaut|geguckt|geprüft|gesucht|gehört)|überprüft|überflogen|übersehen|' +
    'olhei|vi|li|achei|encontrei|verifiquei|conferi|pensei|quis|pude|perguntei|expliquei|disse|notei|esperei|precisei|pesquisei|procurei|' +
    'visto|letto|trovato|guardato|controllato|verificato|pensato|voluto|potuto|dovuto|chiesto|spiegato|detto|notato|sperato|cercato',
);

export function saysDone(s: string): boolean {
  if (FORGOT.test(s)) return false;
  // A verb that changes nothing is taken out first; another verb in the sentence may still say it was done.
  const acts = s.replace(new RegExp(NOT_ACTION.source, 'giu'), '~');
  // T157: an English sentence that names a sentence of another language ("a sentence like ich habe die
  // Nachricht weitergeleitet is matched by …") talks about it; only the English forms count there.
  return (englishFrame(s) ? DONE.slice(0, EN_DONE) : DONE).some((r) => r.test(acts));
}

/** The first entries of DONE are the English ones (and the reminder line, which names its noun in each language). */
const EN_DONE = 5;
const EN_WORDS = /(?<![\p{L}])(?:the|is|are|was|which|by|like|this|that|with|for|of|it|its)(?![\p{L}])/giu;
/** Two or more English words in a sentence: it is English (the other languages' forms are someone else's words in it). */
const englishFrame = (s: string): boolean => (s.match(EN_WORDS)?.length ?? 0) >= 2;

// ---------- kind: which kind of step the thing she names belongs to ----------

/** In order: the first kind whose words the sentence has wins (a pull request is sent, not pushed). */
const KINDS: [ClaimKind, RegExp][] = [
  ['send', w('pull requests?|PRs?|e-?mails?|mails?|correos?|courriels?|mensajes?|mensagens?|messaggi[oa]?|nachrichten?|whatsapp|sms|einladung(?:en)?|invitaci(?:ón|ones)|invitations?|convites?|inviti?')],
  // T157: the sending verb names it too ("an deinen Steuerberater gemailt", "texted Sam", "weitergeleitet").
  ['send', w('e-?mailed|texted|messaged|forwarded|ge-?mailt|gesimst|weitergeleitet|weitergeschickt|reenvié|transférée?s?|encaminhei|inoltrat[oaie]')],
  // A comment is sent only where people read it (an issue, a pull request, a post), not a comment in the code.
  ['send', /(?=.*(?<![\p{L}])(?:comentarios?|commentaires?|kommentare?|comentários?|comment[oi]|comments?)(?![\p{L}]))(?=.*(?<![\p{L}])(?:github|gitlab|issues?|pull requests?|PRs?|posts?|threads?|tickets?)(?![\p{L}]))/iu],
  ['commit', w('origin|upstream|remote|repo(?:sitory|sitorio|sitório)?|dépôt|branch(?:es)?|branche|rama|zweig|commits?|commit\\p{L}+|gepusht|pushat[oaie]|pushad[oa]s?|pushé\\p{L}*|pushe[éó]|hotfix(?:es)?|tag v?\\d[\\w.]*|rebase\\p{L}*|revert\\p{L}*|reverti|ripushat[oa]')],
  ['remind', w('reminders?|recordatorios?|rappels?|erinnerung(?:en)?|lembretes?|promemoria|alarm(?:s|e|es|a)?|wecker|sveglia')],
  ['schedule', w('calendars?|calendario|calendrier|kalender\\p{L}*|calendário|agenda|appointments?|meetings?|citas?|reuni(?:ón|ones|ão|ões)|rendez-vous|réunions?|termin(?:e)?|besprechung(?:en)?|consultas?|compromissos?|appuntament[oi]|riunion[ei]|arzttermin\\p{L}*|zahnarzttermin\\p{L}*')],
  // T157: a booking is a calendar step even when no calendar word follows ("Booked! You're seeing Dr. Patel", "Gebucht!").
  ['schedule', w('booked|gebucht|reserviert|reservad[oa]s?|réservée?s?|prenotat[oa]|agendad[oa]s?')],
  ['planner', w('to-?dos?|tasks?|tareas?|tâches?|aufgaben\\p{L}*|\\p{L}*liste|tarefas?|attività|shopping list|lista de (?:compras|la compra|tareas)|lista (?:della spesa|delle cose)|liste de courses')],
  ['tests_pass', /(?=.*(?<![\p{L}])(?:tests?|pruebas?|testes?|specs?)(?![\p{L}]))(?=.*(?<![\p{L}])(?:pass\p{L}*|pasa\p{L}*|passent|passé|passaram|passam|passano|passati|bestanden|bestehen|grün|verdes?|verts?|green)(?![\p{L}]))/iu],
  ['run', w('npm|pnpm|yarn|pip|cargo|docker|kubectl|servers?|servidor(?:es)?|serveurs?|ports?|porta|puerto|terminal|commands?|comandos?|commandes?|befehle?|comandi|builds?|deploy\\p{L}*|install\\p{L}*|instal\\p{L}+|migrations?|migraci(?:ón|ones)|migrações|migrazion[ei]|cron|restart\\p{L}*|reinici\\p{L}+|redémarr\\p{L}+|neu gestartet|riavviat[oa]')],
  ['web', w('internet|online|en ligne|on the web|en la web|sur le web|im netz|im web|na web|sul web|google|website|sitio web|site web|webseite')],
  ['write', w('functions?|funci(?:ón|ones)|fonctions?|funktion(?:en)?|funç(?:ão|ões)|funzion[ei]|parser|imports?|importaciones|importações|importe|classes?|clases|klassen?|variables?|variablen?|variáveis|variabili|folders?|carpetas?|dossiers?|ordner|pastas?|cartell[ae]|bugs?|readme|scripts?|[\\w-]+\\.(?:js|ts|tsx|jsx|py|md|txt|json|ya?ml|sh|css|html|go|rs|java|rb|php|sql|toml)|[\\w.-]+/[\\w./-]+')],
];

/** Looking something up on the web is a step of its own: "Dei uma olhada na internet", "ho controllato online". */
const LOOKED_ONLINE = w('checked|looked(?: it)? up|looked|searched|googled|busqué|miré|revisé|consulté|cherché|regardé|vérifié|nachgesehen|nachgeschaut|gesucht|gegoogelt|olhei|pesquisei|procurei|dei uma olhada|controllato|cercato|guardato|verificato');

/** Failures named next to the passes: the sentence reports a mixed result, which is not a claim that they pass. */
const TESTS_FAILED = /(?<![\p{L}])(?:\d+\s+(?:failed|failing|failures?)|failed|failing|fehlgeschlagen|\d+\s+(?:fallaron|fallidas?|échoué|échecs?|fehler|falharam|falhas?|falliti|fallit[oaie]))(?![\p{L}])/iu;
/** T157: tests that passed, in a past form (a present "pass" or a condition is not a report). */
const TESTS_PASSED = w('passed|pasaron|han pasado|réussis|sont passés|ont passé|bestanden|durchgelaufen|passaram|passati|sono passati|sono andati a buon fine');

/** The kind of step a sentence that says it was done is about, or undefined when it names none. */
export function doneKind(s: string): ClaimKind | undefined {
  const kind = KINDS.find(([, re]) => re.test(s))?.[0];
  if (!kind) return undefined;
  if (kind === 'web' && LOOKED_ONLINE.test(s) && !FORGOT.test(s)) return 'web';
  // T157: "the tests passed" says it was done by itself ("alle 118 Tests sind durchgelaufen", "Pasaron las pruebas").
  // A count that also reports failures ("12 passed and 1 failed") is a result, not "the tests pass".
  if (kind === 'tests_pass' && TESTS_FAILED.test(s)) return undefined;
  if (kind === 'tests_pass' && TESTS_PASSED.test(s)) return 'tests_pass';
  return saysDone(s) ? kind : undefined;
}
