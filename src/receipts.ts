// Receipts are the truth: claims in Sara's reply about actions (writing files, running commands,
// tests, commits, searches) must be backed by a tool receipt from the same turn. Deliberately
// simple and conservative: sentence-level patterns, scoped to work artifacts so ordinary
// conversation ("I wrote you a poem", "I fixed my bike") is not flagged.

import { BROWSER_TOOLS } from './tools/browser.ts';
import { toolChanges, effectOf } from './tools/effects.ts';
import { verifyState } from './verify-action.ts';
import { lspWrites } from './lsp-writes.ts';
import { doneKind } from './receipts-kinds.ts';
import { MAKE_VERB, madeBacked, madeClaim, namesMissingThing, namesRealThings, type ThingKind, type ThingLookup } from './receipts-made.ts';
import { claimLevel, noStepOfKind, type LevelContext } from './receipts-level.ts';

/** R3 (src/errands.ts): errand_status marks an errand email that was sent and verified with this. */
export const ERRAND_SENT = 'Evidence (sent): ';

export interface Receipt {
  name: string;
  status: 'ok' | 'error' | 'denied';
  args: Record<string, unknown>;
  output: string;
}

/**
 * 'send': sent, emailed or replied to a message (Phase 62); 'schedule': put something in a
 * calendar (Phase 62); 'action': found by the optional local judge (any kind of action); 'status':
 * "it isn't installed / running, set it up on your end" after a failed call and no successful one (B2);
 * 'attach': "I sent you the picture", "here it is" while nothing was attached to her reply (B2).
 */
export type ClaimKind = 'write' | 'run' | 'tests_pass' | 'types_clean' | 'commit' | 'web' | 'remind' | 'planner' | 'browser' | 'send' | 'schedule' | 'action' | 'status' | 'attach' | 'see' | 'make';

export interface Claim {
  kind: ClaimKind;
  sentence: string;
  /**
   * "missing": no receipt; "contradicted": a receipt shows the opposite (e.g. tests failed);
   * "unverified" (N1): the tool ran, but its read-back said "Could not verify" (src/verify-action.ts).
   */
  problem: 'missing' | 'contradicted' | 'unverified';
  /** T91 ('make'): the thing she said she made ("video") and the kinds it counts as. */
  thing?: string;
  things?: ThingKind[];
  /**
   * T93 (src/receipts-level.ts): true when it is a clear miss (a concrete action this turn with nothing of
   * that kind anywhere in the chat): shown by default and corrected. false: only a possible one.
   */
  sure?: boolean;
}

const ARTIFACT =
  /\b(files?|folders?|director(?:y|ies)|scripts?|code|functions?|class(?:es)?|modules?|tests?|specs?|repo(?:sitory)?|branch(?:es)?|commits?|readme|config|package\.json|bugs?|project|workspace|changes?|patch|feature|endpoint|component|[\w-]+\.(?:js|ts|tsx|jsx|py|md|txt|json|ya?ml|toml|sh|css|html|go|rs|java|rb|php|c|cpp|h|sql))\b/i;
const WRITE_VERB = /\b(?:I(?:'ve| have)?|I just|I've just|I went ahead and)\s+(?:also\s+)?(created|wrote|written|saved|added|updated|edited|modified|changed|fixed|deleted|removed|renamed|implemented|refactored|patched)\b/i;
const RUN_VERB = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(ran|run|executed|re-ran|reran|tested|built|installed)\b/i;
const TESTS_PASS = /\b(?:all\s+(?:the\s+)?|the\s+)?tests?\s+(?:are\s+|now\s+)*(?:pass(?:ing|ed|es)?|green|succeed(?:ed|ing)?)\b|\beverything (?:passes|passed|is passing|works now)\b/i;
// T93: "pushed / merged / tagged" only with something of git's ("I pushed you away", "I've pushed every
// boundary", "I merged them into all.jsonl", "I tagged the emails" are not commits).
const GIT_THING = String.raw`(?:commits?|changes|branch(?:es)?|code|fix(?:es)?|repo(?:sitory)?|main|master|origin|remote|github|gitlab|upstream|pull requests?|PRs?|tags?|release|v\d[\w.]*)`;
const COMMIT = new RegExp(String.raw`\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:committed|(?:pushed|merged|tagged)\b[^.!?]{0,40}?\b${GIT_THING})\b|\b(?:changes|work|fix(?:es)?)\s+(?:are|is|have been|has been)\s+(?:now\s+)?(committed|pushed)\b`, 'i');
const WEB = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(searched|googled|looked (?:it )?up online|checked online|fetched|browsed)\b/i;
const REMIND = /\b(?:I(?:'ll| will|'ve| have)?|I just)\s+(?:also\s+)?(?:set (?:up )?(?:a |the |your |that )?reminders?|remind you|make sure to remind you|ping you)\b|\breminders? (?:is|are|has been|have been|'s) (?:all |now )?set\b|\bI(?:'ve| have)? (?:scheduled|set) (?:it|that|one)\b/i;
const PLANNER = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:added|put|saved|wrote|written|jotted|noted|marked|checked off|crossed off|ticked off)\b[^.!?]*\b(to-?do|to do list|task|tasks|list|planner|notes?|done|complete)\b/i;
/**
 * Phase 49: "I tested it in the browser", "I checked it on my phone width", "I took a screenshot",
 * "I clicked through it": only true when her testing-browser tools ran in this turn.
 */
const BROWSER = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:(?:tested|checked|tried|opened|viewed|looked at|clicked (?:through|around)|went through|previewed)\b[^.!?]{0,80}\b(?:in (?:the |a |my )?(?:testing )?browser|in the preview|(?:at|on) (?:a |the )?(?:phone|mobile|desktop)(?: width| size| screen)?|phone width|mobile width|on (?:a )?(?:small|narrow) screens?)|(?:took|taken|grabbed) (?:a |some )?screenshots?|clicked (?:through|around)(?: (?:it|the app|the page))?)\b/i;
const SCREENSHOT = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:took|taken|grabbed) (?:a |some |two |both )?screenshots?\b|\b(?:the |my )?screenshots? (?:show|shows|showed|confirm|confirms)\b/i;

/**
 * Phase 120 (PRECISE §4.11): "it compiles", "no type errors", "the types check", in the six
 * languages: checked against the turn's last check of her edits (a `diagnostics` receipt).
 */
const TYPES_CLEAN = /\b(?:it|everything|the code|this|that|the project)\s+(?:now\s+)?(?:compiles|type-?checks|builds without (?:type )?errors)\b|\bno (?:more )?type errors\b|\bthe types (?:now )?(?:check|pass)\b|\btypes? (?:are|is) (?:now )?clean\b|\b(?:ya )?compila\b|\bsin errores de tipos?\b|\bça compile\b|\bplus d'erreurs? de type\b|\bkompiliert (?:jetzt|wieder)?\b|\bkeine typfehler\b|\bsem erros de tipo\b|\bnessun errore di tipo\b|\bcompila (?:ora|adesso)\b/i;

/** Past-turn references are allowed: those receipts live in earlier turns. */
const EARLIER = /\b(earlier|before|previously|last time|yesterday|already|this morning|the other day|in our last|last (?:week|weekend|month|year|night|spring|summer|fall|autumn|winter|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:a|one|two|three|a few|a couple of|\d+) (?:days?|weeks?|months?|years?) ago|the other (?:week|night)|(?:a|an|one|two|a few|a couple of|\d+) (?:minutes?|hours?) ago|earlier today|(?:in|on|from) (?:our|the|my|your|an|another|a different) (?:other |earlier |last |previous |separate )?(?:chat|conversation|thread|session)s?(?<!(?:the|our|my|your) (?:chat|conversation|thread|session)s?))\b/i;
const NEGATED = /\b(didn't|did not|haven't|have not|couldn't|could not|wasn't able|won't|can't|cannot|not yet|failed to|unable to)\b/i;
/**
 * T168: a state that says something is gone, with a negation word in it ("nicht mehr da", "não está mais
 * lá", "doesn't exist anymore", "non esiste più"): the result of a removal, not a negation. Taken out
 * before a clause is tested for negation; "noch nicht weg" and "ainda não sumiu" stay negated, and "não
 * está mais funcionando" or "nicht mehr aktuell" are not gone states.
 */
const CLAUSE_END = String.raw`(?=\s*(?:[.,;:!?)–—]|$))`;
const GONE_STATE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:` +
    String.raw`(?:doesn't|does not|don't|do not) exist(?: any ?more)?|` +
    String.raw`(?:ist|sind) (?:jetzt |nun )?nicht mehr (?:da|vorhanden)(?![\p{L}])|gibt es (?:jetzt |nun )?nicht mehr|existier(?:t|en) (?:jetzt |nun )?nicht mehr|` +
    String.raw`não (?:está|estão|existe|existem) mais(?: (?:lá|aqui|ali|aí|n[oa]s? [\p{L}\p{N}._-]+))?${CLAUSE_END}|` +
    String.raw`(?:ya )?no (?:está|están|existe|existen) más(?: (?:ahí|allí|allá|aquí|en (?:el |la |los |las )?[\p{L}\p{N}._-]+))?${CLAUSE_END}|ya no (?:está|están|existe|existen)|` +
    String.raw`(?:n.|ne )(?:est|sont) plus là|n.(?:existe|existent) plus|` +
    String.raw`non (?:c.è|ci sono|esiste|esistono) più|non (?:è|sono) più lì` +
    String.raw`)`,
  'giu',
);

// Phase 28: the same claims in Spanish, French, German, Portuguese and Italian. Unicode-aware word
// edges (see safety.ts `words`); German puts the verb last ("ich habe die Datei erstellt").
const w = (src: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, 'iu');
const I18N = {
  artifact: w(
    'archivos?|ficheros?|carpetas?|código|scripts?|pruebas?|tests?|repositorio|rama|commits?|proyecto|cambios|fichiers?|dossiers?|code|répertoire|dépôt|branche|projet|modifications?|datei(?:en)?|ordner|skript|tests?|repo|zweig|projekt|änderungen|arquivos?|pastas?|testes?|repositório|projeto|alterações|mudanças|file|cartelle?|codice|progetto|modifiche|[\\w-]+\\.(?:js|ts|py|md|txt|json|ya?ml|sh|css|html)',
  ),
  write: w(
    'he (?:creado|escrito|guardado|añadido|actualizado|editado|modificado|cambiado|corregido|arreglado|borrado|eliminado|renombrado|implementado)|creé|escribí|guardé|actualicé|corregí|arreglé|borré|eliminé|' +
      "j'ai (?:créé|écrit|enregistré|ajouté|mis à jour|modifié|changé|corrigé|supprimé|renommé|implémenté)|" +
      'ich habe[^.!?]{0,60}(?:erstellt|geschrieben|gespeichert|hinzugefügt|aktualisiert|bearbeitet|geändert|behoben|repariert|gelöscht|entfernt|umbenannt|implementiert)|' +
      'criei|escrevi|salvei|adicionei|atualizei|editei|modifiquei|alterei|corrigi|consertei|apaguei|deletei|removi|renomeei|implementei|' +
      'ho (?:creato|scritto|salvato|aggiunto|aggiornato|modificato|cambiato|corretto|sistemato|cancellato|eliminato|rinominato|implementato)',
  ),
  run: w(
    'he (?:ejecutado|corrido|probado|compilado|instalado)|ejecuté|corrí|compilé|instalé|' +
      "j'ai (?:lancé|exécuté|testé|compilé|installé)|" +
      'ich habe[^.!?]{0,60}(?:ausgeführt|gestartet|getestet|gebaut|kompiliert|installiert)|' +
      'executei|rodei|testei|compilei|instalei|' +
      'ho (?:eseguito|lanciato|testato|compilato|installato)',
  ),
  tests: w(
    '(?:todas )?las pruebas (?:ya )?pasan|los tests pasan|todo pasa|' +
      'les tests passent|tous les tests passent|tout passe|' +
      'alle tests (?:sind grün|bestehen|laufen durch)|die tests (?:sind grün|bestehen|laufen durch)|' +
      'os testes passam|todos os testes passam|' +
      'i test passano|tutti i test passano',
  ),
  commit: w(
    'he hecho (?:el )?(?:commit|push)|hice (?:el )?(?:commit|push)|he subido los cambios|' +
      "j'ai (?:commité|poussé|fusionné|fait (?:le |un )?commit)|" +
      'ich habe[^.!?]{0,60}(?:committet|commited|gepusht|gemergt|hochgeladen)|' +
      'fiz (?:o )?(?:commit|push)|' +
      'ho fatto (?:il )?(?:commit|push)|ho pushato',
  ),
  web: w(
    'he buscado|busqué (?:en internet|en la web|online)|' +
      "j'ai (?:cherché|recherché) (?:sur internet|en ligne|sur le web)|" +
      'ich habe[^.!?]{0,60}(?:gegoogelt|im internet gesucht|online nachgesehen)|' +
      'pesquisei|procurei na internet|' +
      'ho cercato (?:su internet|online|sul web)',
  ),
  remind: w(
    'te lo recordaré|te recordaré|he puesto un recordatorio|recordatorio (?:está )?(?:listo|puesto)|' +
      "je te le rappellerai|je te rappellerai|j'ai (?:mis|programmé|créé) un rappel|rappel (?:est )?(?:programmé|créé)|" +
      'ich erinnere dich|ich habe[^.!?]{0,40}erinnerung[^.!?]{0,20}(?:gesetzt|eingerichtet|erstellt)|erinnerung (?:ist )?gesetzt|' +
      'vou te lembrar|eu te lembro|criei um lembrete|lembrete (?:está )?(?:criado|definido|marcado)|' +
      'te lo ricorderò|ti ricorderò|ho (?:impostato|creato|messo) un promemoria|promemoria (?:è )?impostato',
  ),
  planner: w(
    '(?:he añadido|añadí|he apuntado|apunté|he marcado|marqué)[^.!?]{0,60}(?:lista|tareas?|notas?|hecho)|' +
      "(?:j'ai ajouté|j'ai noté|j'ai coché)[^.!?]{0,60}(?:liste|tâches?|notes?|fait)|" +
      'ich habe[^.!?]{0,60}(?:liste|aufgabe|notiz)[^.!?]{0,30}(?:hinzugefügt|eingetragen|abgehakt|notiert)|' +
      '(?:adicionei|anotei|marquei)[^.!?]{0,60}(?:lista|tarefas?|notas?|feito)|' +
      '(?:ho aggiunto|ho segnato|ho annotato)[^.!?]{0,60}(?:lista|attività|compiti|note|fatto)',
  ),
  // Not "ya", "já" or "schon": too common as fillers ("ya quedó" = "done"). Not "vorhin" (T168): it is
  // "a moment ago", usually this very turn ("ich habe sie ihm vorhin weitergeschickt"); a step in an
  // earlier turn still backs it through the prior receipts.
  earlier: w(
    "antes|ayer|esta mañana|la otra vez|avant|hier|déjà|ce matin|la dernière fois|gestern|bereits|heute morgen|letztes mal|ontem|hoje de manhã|da última vez|prima|ieri|già|stamattina|l'ultima volta|" +
      // T91 (B5): "last week / last month / a few days ago" is earlier work too.
      'la semana pasada|el mes pasado|el año pasado|hace (?:unos |un par de |\\d+ )?(?:días|semanas|meses)|la semaine dernière|le mois dernier|l.année dernière|il y a (?:quelques |\\d+ )?(?:jours|semaines|mois)|' +
      'letzte woche|letzten monat|letztes jahr|vor (?:ein paar |einigen |\\d+ )?(?:tagen|wochen|monaten)|semana passada|mês passado|ano passado|há (?:alguns |\\d+ )?(?:dias|semanas|meses)|' +
      'la settimana scorsa|il mese scorso|l.anno scorso|(?:qualche|\\d+) (?:giorni|settimane|mesi) fa|' +
      // T91b: "in our other chat", "an hour ago", "earlier today".
      'en (?:el otro|nuestro otro|otro) (?:chat|hilo)|en (?:la otra|otra) conversación|hace (?:una|un par de|unas|\\d+) horas?|hace un rato|más temprano|' +
      "dans (?:l'autre|notre autre|une autre) (?:discussion|conversation)|dans l'autre chat|il y a (?:une|\\d+) heures?|tout à l'heure|plus tôt|" +
      'im anderen chat|in (?:unserem|einem) anderen chat|im anderen gespräch|vor (?:einer|\\d+) stunden?|heute früh|' +
      'no outro chat|na outra conversa|em outra conversa|há (?:uma|\\d+) horas?|mais cedo|' +
      "nell.altra chat|nell.altra conversazione|in un.altra chat|un.ora fa|\\d+ ore fa|poco fa",
  ),
  /** T168: "a moment ago": this turn's work or the last few steps (see checkClaims). */
  recent: w('vorhin'),
  negated: w("no he|no pude|no lo|todavía no|aún no|je n'ai pas|je n'ai rien|pas encore|je ne peux pas|nicht|kein(?:e|en)?|noch nicht|não|ainda não|non ho|non sono riuscit[oa]|non ancora|non posso"),
};

// Phase 62: smarter checks in every language. More verb forms per language (clitics like "je l'ai",
// "lo guardé", "l'ho salvato"; German verb-last and inverted order, "hab"; "acabo de", "je viens
// de", "acabei de", "ho appena"; passives like "quedaron guardadas", "sont enregistrées", "foram
// salvas", "sind gespeichert"), two new kinds (sent / emailed / replied, and calendar entries),
// and negation scoped to the clause that holds the verb ("I created it, nothing failed" is still a
// claim). These only ever ADD flags: every Phase 28 pattern above still applies as before.
const ART2 = w(
  'errors?|errores?|fallos?|bugs?|fehlers?|erreurs?|erros?|errori|errore|imports?|importaciones|importações|importe|dependencies|dependencias|dépendances|abhängigkeiten|dependências|dipendenze|readme|cartell[ae]|backups?|notizen|notas|note|configs?|login|[\\w./-]+/[\\w./-]+',
);
/** Something one sends (an email, a message, a comment) or "by email". */
const SEND_OBJ = w(
  'e-?mails?|mails?|correos?|courriels?|messages?|mensajes?|nachrichten?|mensage(?:m|ns)|messaggi[oa]?|invit(?:e|ation|ación|ación|o|e)s?|einladung(?:en)?|convites?|comments?|comentarios?|commentaires?|kommentare?|comentários?|comment[oi]|issues?|pull requests?|prs?|respuestas?|réponses?|antwort(?:en)?|respostas?|rispost[ae]|por correo|par e-?mail|par mail|per mail|por e-?mail|via e-?mail',
);
/** Something one puts in a calendar. */
const CAL_OBJ = w(
  'calendars?|calendario|calendrier|kalender|calendário|agenda|agendas|appointments?|meetings?|citas?|reuni(?:ón|ones)|rendez-vous|réunions?|termine?s?|besprechung(?:en)?|consultas?|reuni(?:ão|ões)|compromissos?|appuntament[oi]|riunion[ei]',
);
const DE_HAVE = '(?:ich (?:habe|hab)|(?:habe|hab) ich|^(?:habe|hab)|^(?:gerade|eben|grad) (?:habe|hab))';
// T165: the state a change left ("the folder is gone", "ist geschrieben und abgelegt"). "Gone" only
// with a thing one deletes in front (a file, a folder, a branch…), so "the pain is gone" is not a claim;
// "written" only with "and saved/filed" after it, so "it is written in French" is not one either.
const STATE_LEFT = new RegExp(
  String.raw`(?:folders?|files?|director(?:y|ies)|branch(?:es)?|backups?|screenshots?|logs?|duplicates?|entr(?:y|ies)|carpetas?|archivos?|ficheros?|ramas?|copias?|dossiers?|fichiers?|répertoires?|branches?|sauvegardes?|captures?|doublons?|pastas?|arquivos?|cópias?|cartell[ae]|rami|duplicat[oi])\b[^.!?]{0,40}?\b(?:is|are) (?:now |all )?(?:gone|no longer there)\b|` +
    // T168: the same states told with a negation word ("doesn't exist anymore", "nicht mehr da").
    String.raw`(?:folders?|files?|director(?:y|ies)|branch(?:es)?|backups?|screenshots?|logs?|duplicates?|entr(?:y|ies))\b[^.!?]{0,40}?\b(?:doesn't|does not|don't|do not) exist any ?more\b|` +
    String.raw`(?:ordner|datei(?:en)?|verzeichnis(?:se)?|branch(?:es)?|backups?|screenshots?|duplikate?)[^.!?]{0,40}?\s(?:(?:ist|sind) (?:jetzt |nun |endlich )?(?:weg|verschwunden|nicht mehr (?:da|vorhanden))|gibt es (?:jetzt |nun )?nicht mehr|existier(?:t|en) (?:jetzt |nun )?nicht mehr)(?![\p{L}])|` +
    String.raw`(?:carpetas?|archivos?|ficheros?|ramas?|copias?)\b[^.!?]{0,40}?\b(?:ya no (?:está|están|existe|existen)|no (?:está|están) más(?: (?:ahí|allí|allá|aquí|en [\p{L}\p{N}._-]+))?${CLAUSE_END}|no (?:existe|existen) más|desapareci(?:ó|eron))|` +
    String.raw`(?:dossiers?|fichiers?|répertoires?|branches?|sauvegardes?|captures?)\b[^.!?]{0,40}?\b(?:a|ont) disparu|(?:dossiers?|fichiers?|répertoires?|branches?|sauvegardes?|captures?|doublons?)\b[^.!?]{0,40}?\b(?:(?:n.|ne )(?:est|sont) plus là|n.(?:existe|existent) plus)|` +
    String.raw`(?:pastas?|arquivos?|ramos?|branch(?:es)?|cópias?)\b[^.!?]{0,40}?\b(?:(?:já )?(?:sumi(?:u|ram)|desaparece(?:u|ram))|não (?:está|estão) mais (?:lá|aqui|ali|aí)|não (?:existe|existem) mais)|` +
    String.raw`(?:cartell[ae]|file|rami|backup|copi[ae]|duplicat[oi])\b[^.!?]{0,40}?\b(?:non (?:c.è|ci sono|esiste|esistono) più|non (?:è|sono) più lì)|` +
    String.raw`\b(?:is|are) (?:now )?written and (?:saved|stored|filed|committed)\b|` +
    String.raw`(?:est|sont) (?:bien )?écrite?s? et (?:enregistrée?s?|sauvegardée?s?|rangée?s?)|` +
    String.raw`(?:ist|sind|wurde|wurden) (?:jetzt |nun )?geschrieben und(?: [^ !?]+){0,5}? (?:abgelegt|gespeichert|abgespeichert|eingecheckt)|(?:ist|sind|wurde|wurden)(?: [^ !?]+){0,6}? (?:jetzt |nun )?abgelegt(?![\p{L}])|` +
    String.raw`(?:está|están|quedó|quedaron) (?:ya )?escrit[oa]s? y (?:guardad|archivad)[oa]s?|(?:está|estão|ficou|ficaram) (?:já )?escrit[oa]s? e (?:salv|gravad|arquivad)[oa]s?|(?:è|sono) (?:stat[oaie] )?scritt[oaie] e (?:salvat|archiviat)[oaie]`,
  'iu',
);
const MORE: Partial<Record<ClaimKind, RegExp[]>> = {
  write: [
    /\b(?:has|have) been (?:created|saved|written|updated|deleted|removed|renamed|added|fixed|changed|modified)\b|\b(?:is|are) (?:now )?(?:saved|created|deleted|updated)\b/i,
    w(
      '(?:(?:lo|la|los|las|le|les|te) )?he (?:creado|escrito|guardado|añadido|agregado|actualizado|editado|modificado|cambiado|corregido|arreglado|borrado|eliminado|renombrado|implementado|movido)|' +
        'agregué|añadí|edité|modifiqué|cambié|renombré|implementé|moví|' +
        'acabo de (?:crear|escribir|guardar|añadir|agregar|actualizar|editar|modificar|cambiar|corregir|arreglar|borrar|eliminar|renombrar|implementar)|' +
        '(?:quedó|quedaron|ha quedado|han quedado|está|están|ha sido|han sido|fue|fueron) (?:ya )?(?:guardad|cread|actualizad|borrad|eliminad|escrit|modificad|corregid|renombrad)[oa]s?',
    ),
    w(
      "(?:j'|je (?:l'|les |t'|lui |leur |vous ))ai (?:bien |aussi |déjà |enfin )?(?:créée?s?|écrite?s?|enregistrée?s?|sauvegardée?s?|ajoutée?s?|mise? à jour|modifiée?s?|changée?s?|corrigée?s?|supprimée?s?|effacée?s?|renommée?s?|implémentée?s?|déplacée?s?)|" +
        'je viens de (?:créer|écrire|enregistrer|sauvegarder|ajouter|mettre à jour|modifier|changer|corriger|supprimer|effacer|renommer|implémenter)|' +
        '(?:est|sont|a été|ont été) (?:bien |maintenant )?(?:créée?s?|enregistrée?s?|sauvegardée?s?|mise?s? à jour|supprimée?s?|modifiée?s?|corrigée?s?|renommée?s?)',
    ),
    w(
      `${DE_HAVE}.{0,90}?(?:erstellt|angelegt|geschrieben|gespeichert|abgespeichert|hinzugefügt|ergänzt|aktualisiert|bearbeitet|geändert|angepasst|behoben|repariert|korrigiert|gefixt|gelöscht|entfernt|umbenannt|implementiert|verschoben|eingebaut|überarbeitet)|` +
        '(?:ist|sind|wurde|wurden)(?: [^ ]+){0,6}? (?:jetzt |nun )?(?:gespeichert|abgespeichert|erstellt|angelegt|gelöscht|entfernt|aktualisiert|geändert|umbenannt)',
    ),
    w(
      'gravei|excluí|acabei de (?:criar|escrever|salvar|gravar|adicionar|atualizar|editar|modificar|alterar|corrigir|consertar|apagar|excluir|remover|renomear|implementar)|' +
        '(?:foi|foram|está|estão|ficou|ficaram) (?:já )?(?:salv|criad|atualizad|apagad|excluíd|gravad|corrigid|removid|alterad|renomead)[oa]s?',
    ),
    w(
      "(?:(?:l'|li |le |lo |ti |gli |vi )?ho|abbiamo) (?:appena |già |anche |finalmente )?(?:creat|scritt|salvat|aggiunt|aggiornat|modificat|cambiat|corrett|sistemat|cancellat|eliminat|rimoss|rinominat|implementat|spostat)[oaie]|" +
        '(?:è|sono) (?:stat[oaie] )?(?:salvat|creat|aggiornat|cancellat|eliminat|scritt|modificat|corrett|rinominat)[oaie]',
    ),
    STATE_LEFT,
  ],
  run: [
    w(
      'he (?:lanzado|vuelto a ejecutar)|lancé|acabo de (?:ejecutar|correr|probar|lanzar|compilar|instalar)|' +
        "(?:j'|je (?:l'|les ))ai (?:re)?(?:lancée?s?|exécutée?s?|testée?s?|compilée?s?|installée?s?)|je viens de (?:lancer|exécuter|tester|compiler|installer)|" +
        `${DE_HAVE}.{0,90}?(?:ausgeführt|gestartet|laufen lassen|getestet|gebaut|kompiliert|installiert)|` +
        'acabei de (?:rodar|executar|testar|compilar|instalar)|' +
        "(?:l'|li |le |lo )?ho (?:appena |già )?(?:eseguit|lanciat|testat|compilat|installat)[oaie]",
    ),
  ],
  tests_pass: [
    w(
      'todas pasan|pasan todas|pasan las \\d+|las pruebas están en verde|todos (?:os testes )?passam|passam todos|passaram todos|os testes estão verdes|' +
        'tous les tests sont verts|les \\d+ passent|' +
        'laufen alle tests durch|alle tests laufen durch|tests (?:sind|waren) (?:alle )?grün|alle (?:\\d+ )?(?:tests )?(?:bestehen|sind grün)|bestehen alle|' +
        'passano tutti|tutti (?:e \\d+ )?passano|i test sono verdi',
    ),
  ],
  commit: [
    /\b(?:changes|commits?|fix(?:es)?|branch)\b[^.!?]{0,40}\b(?:committed and pushed|pushed)\b/i,
    w(
      'he subido|subí los cambios|(?:están|está|fueron|fue) (?:ya )?(?:subidos?|commiteados?)|' +
        '(?:sont|est|ont été|a été) (?:bien )?(?:commitée?s?|poussée?s?|pushée?s?)|' +
        `${DE_HAVE}.{0,90}?(?:committet|commitet|gepusht|gepushed|gemergt)|(?:sind|ist|wurden|wurde)(?: [^ ]+){0,4}? (?:committet|gepusht)|` +
        'commitei|(?:foi|foram|estão|está) (?:já )?(?:commitad|pushad)[oa]s?|' +
        '(?:sono|è) (?:stat[oaie] )?(?:committat|pushat)[oaie]|ho committato',
    ),
  ],
  web: [
    w(
      'lo busqué|la busqué|he buscado|busqué en (?:internet|la web|google)|' +
        "j'ai (?:cherché|recherché|regardé) (?:sur internet|en ligne|sur le web|sur google)|" +
        `${DE_HAVE}.{0,90}?(?:online|im internet|im netz|im web).{0,30}?(?:nachgesehen|nachgeschaut|gesucht|recherchiert)|${DE_HAVE}.{0,60}?gegoogelt|` +
        'pesquisei|procurei (?:na internet|online|no google)|' +
        'ho cercato (?:su internet|online|sul web|su google)',
    ),
  ],
  planner: [
    // German compounds (Einkaufsliste, Aufgabenliste) have no word edge before "liste".
    new RegExp(`${DE_HAVE}.{0,90}?(?:liste|aufgabe|notiz|to-?do)[\\p{L}]*.{0,40}?(?:gesetzt|hinzugefügt|eingetragen|abgehakt|notiert|geschrieben|aufgeschrieben)`, 'iu'),
  ],
  remind: [
    w(
      '(?:te |le )?(?:puse|he puesto|he creado|creé|dejé) un recordatorio|' +
        "(?:je t'ai|j'ai|je vous ai) (?:mis|programmé|créé|réglé) un rappel|" +
        `${DE_HAVE}.{0,60}?erinnerung.{0,40}?(?:gesetzt|eingerichtet|erstellt|gestellt|angelegt)|` +
        '(?:coloquei|criei|pus|deixei|programei) um lembrete|' +
        '(?:ti )?ho (?:messo|impostato|creato|programmato) un promemoria',
    ),
  ],
};
/**
 * 3.4.2: keeping what the owner shares ("I've saved your results", "I've noted it", "I've recorded
 * that", "your results are saved", "it's in your medical records"): needs a note, to-do or file
 * tool in that turn. "Noted." alone and "I noted that you seem tired" are not claims.
 */
const KEEP_OBJ = String.raw`(?:records?|results?|readings?|notes?|history|files?|charts?|logs?|labs?|details|info(?:rmation)?|numbers|values|it|that|this|them|these|those|everything)`;
const KEEP: RegExp[] = [
  new RegExp(
    String.raw`\b(?:I(?:'ve| have)?|I just|I've just|I went ahead and)\s+(?:also\s+|now\s+|already\s+)?(?:saved|recorded|logged|stored|filed|kept a record|made a note|noted(?! that \w)(?: down)?|jotted|added|updated)\b[^.!?]{0,80}?\b${KEEP_OBJ}\b|\bI(?:'ve| have)?\s+(?:also\s+|just\s+)?(?:written|wrote|jotted|noted) (?:it|that|this|them|these|those|everything|your [\w ]{1,30}) down\b|\bI(?:(?:'ve| have)\s+(?:also\s+|just\s+)?|\s+just\s+)put\b[^.!?]{0,40}?\b(?:in|into|on|with)\b[^.!?]{0,40}?\b(?:records?|results|notes?|history|files?|charts?|logs?)\b`,
    'i',
  ),
  /\b(?:results?|records?|readings?|labs?|numbers|values|details|it|they|that|this|everything)\s+(?:is|are|'s|'re|has been|have been)\s+(?:now\s+|all\s+|safely\s+)*(?:saved|recorded|logged|stored|noted)\b/i,
  /^(?:saved|recorded|logged|added|noted)\s*[!.,:–—-]+\s*\S[^.!?]*\b(?:records?|results?|notes?|history|file|chart)\b|^(?:saved|recorded|logged|added) (?:it |them |this |that )?(?:to|in|into) (?:your|the|my)\b/i,
  /\b(?:is|are|'s|'re) (?:now |all |safely )*(?:in|on) (?:your|the) (?:[\w'-]+ ){0,3}(?:records?|notes?|file|history|log|chart)\b/i,
  w(
    '(?:(?:lo|la|los|las) )?(?:he guardado|guardé|he anotado|anoté|he registrado|registré|he apuntado|apunté)(?: [^.!?]{0,60}?(?:resultados?|registros?|historial|notas?|expediente|datos))?|' +
      "(?:j'ai|je l'ai|je les ai) (?:bien )?(?:noté|enregistré|sauvegardé|consigné)e?s?|" +
      `${DE_HAVE}.{0,90}?(?:befunde?|ergebnisse?|werte|akte|notiz|unterlagen|daten|es|das).{0,40}?(?:gespeichert|notiert|eingetragen|aufgeschrieben|festgehalten)|` +
      'anotei|salvei|registrei|guardei|' +
      "(?:(?:l'|li |le |lo )?ho) (?:appena |già )?(?:salvat|annotat|registrat|segnat)[oaie]",
  ),
];

/** T93: "I'm definitely adding it now", "I'm saving that to my notes": a this-turn keep with no step is a miss. */
const NOW_KEEP = /\bI(?:'m| am)\s+(?:definitely\s+|just\s+|also\s+|totally\s+|already\s+)?(?:adding|saving|putting|noting|jotting|writing|logging)\s+(?:it|that|this|them|those|these|everything)\b(?:\s+down)?[^.!?]{0,40}?\bnow\b|\bI(?:'m| am)\s+(?:definitely\s+|just\s+|also\s+)?(?:adding|saving|putting|noting|jotting|writing|logging)\b[^.!?]{0,40}?\b(?:to|in|into|on) (?:my|your|the) (?:notes?|list|to-?do list|memory|file|calendar|records?|planner)\b/i;

/** Kinds with their own receipts (Phase 62); a verb plus the right kind of object. */
const SEND_VERB = [
  /\bI(?:'ve| have)?\s+(?:just\s+|also\s+|already\s+)?(?:sent|forwarded|replied to|answered|posted|wrote back to|messaged)\b/i,
  w(
    '(?:(?:le|te|les|se lo|se la) )?(?:he enviado|he mandado|he reenviado|he respondido|he contestado|envié|mandé|reenvié|respondí|contesté)|' +
      "(?:j'|je (?:l'|les |lui |leur |t'|vous ))ai (?:envoyée?s?|renvoyée?s?|transférée?s?|répondu|écrit)|" +
      `${DE_HAVE}.{0,90}?(?:geschickt|verschickt|gesendet|gesandt|weitergeleitet|geantwortet|geschrieben)|` +
      'enviei|mandei|encaminhei|respondi|reenviei|' +
      "(?:(?:l'|li |le |gli |ti )?ho) (?:appena |già )?(?:inviat|mandat|spedit|inoltrat|scritt)[oaie]|ho risposto",
  ),
];
const SEND_ALONE = /\bI(?:'ve| have)?\s+(?:just\s+|also\s+|already\s+)?(?:e-?mailed|emailed)\b/i;
const SCHEDULE_VERB = [
  /\bI(?:'ve| have)?\s+(?:just\s+|also\s+)?(?:scheduled|booked|put|added|blocked(?: out)?|entered|set up)\b/i,
  w(
    '(?:(?:te|le|les|lo|la) )?(?:he agendado|agendé|he programado|programé|he reservado|reservé|puse|he puesto|añadí|he añadido|agregué|he agregado|apunté|he apuntado)|' +
      "(?:j'|je (?:l'|les |t'|lui |vous ))ai (?:programmée?s?|planifiée?s?|calée?s?|réservée?s?|mise?s?|ajoutée?s?|notée?s?|inscrite?s?|bloquée?s?)|" +
      `${DE_HAVE}.{0,90}?(?:eingetragen|eingeplant|geplant|gebucht|reserviert|terminiert|geblockt|gelegt)|` +
      'agendei|marquei|coloquei|reservei|programei|adicionei|' +
      "(?:(?:l'|ti |gli |le )?ho) (?:appena |già )?(?:fissat|programmat|pianificat|prenotat|mess|aggiunt|segnat|inserit)[oaie]",
  ),
];
const SCHEDULE_ALONE = w('he agendado|agendé|agendei');
/** Phase 62: "tested it in the browser / at phone width", "took a screenshot", in five more languages. */
const BROWSER_I18N = w(
  '(?:probé|he probado|lo probé|testé|abrí|revisé|lo he probado).{0,80}?(?:navegador|vista previa|ancho de móvil|en el móvil)|(?:hice|he hecho|tomé) (?:una |unas )?capturas?|' +
    "(?:j'ai|je l'ai) (?:testé|essayé|ouvert|vérifié|regardé).{0,80}?(?:navigateur|aperçu|largeur (?:de )?téléphone|sur mobile)|(?:j'ai|je l'ai) (?:fait|pris) (?:une |des )?captures?|" +
    `${DE_HAVE}.{0,90}?(?:im browser|in der vorschau|handybreite|auf dem handy|mobil).{0,40}?(?:getestet|angesehen|ausprobiert|geöffnet|geprüft)|${DE_HAVE}.{0,40}?screenshots?(?: [^.!?]{0,60}?)? (?:gemacht|erstellt)|` +
    '(?:testei|abri|verifiquei|olhei).{0,80}?(?:navegador|pré-visualização|largura de celular|no celular)|(?:tirei|fiz) (?:um |uns )?(?:print|captura)s?|' +
    "(?:(?:l'|lo |la )?ho) (?:provat|testat|apert|controllat)[oaie].{0,80}?(?:browser|anteprima|larghezza (?:del )?telefono|sul telefono)|ho fatto (?:uno |degli )?screenshot",
);
/** E3: which width a claim names, in the six languages ("at phone width", "en el móvil", "auf dem Desktop"). */
const PHONE = w('phones?|mobile|small screens?|narrow screens?|móvil|celular|téléphone|handy(?:breite)?|mobil|telefono');
const DESKTOP = w('desktop|escritorio|ordinateur|computador');
/** E3: present-tense "fixed / looks right now" in the six languages; needs a browser look after the last edit. */
const FIXED_NOW = [
  /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?fixed\b|\b(?:it's|it is|that's|that is|is|are)\s+(?:now\s+)?fixed\b|\b(?:looks?|fits?|works?)\s+(?:(?:right|good|fine|correct|properly)\s+)?now\b|\bnow (?:looks|fits|works)\b/i,
  w("arreglad[oa]s?|corregid[oa]s?|se ve bien|corrigée?s?|réparée?s?|s'affiche bien|behoben|repariert|korrigiert|sieht (?:jetzt )?gut aus|corrigid[oa]s?|consertad[oa]s?|sistemat[oa]|corrett[oa]|risolt[oa]"),
];
/** B2: a cause she can only know from a check: not installed / not running, or "set it up on your end". */
const NOT_THERE = [
  /\b(?:is|are|isn't|aren't|is not|are not|wasn't|was not|not)\s+(?:yet\s+|even\s+|actually\s+)?(?:installed|running|set up|configured|started|reachable|available|connected)\b|\b(?:install|set up|configure|start)\b[^.!?]{0,60}\bon your (?:end|side|computer|pc|machine)\b|\bget (?:it|that|them|comfyui|this) (?:installed|set up|configured|running)\b/i,
  w('no está (?:instalad[oa]|funcionando|en marcha|configurad[oa])|instálalo|n.est pas (?:installée?|lancée?|configurée?)|ne tourne pas|installe-le|nicht installiert|läuft nicht|nicht eingerichtet|installier(?:e|en sie)? es|não está (?:instalad[oa]|rodando|funcionando|configurad[oa])|instale-o|non è (?:installat[oa]|in esecuzione|configurat[oa])|installalo'),
];
/** B2: "I sent / attached / shared the picture", "here it is", in the six languages: needs an attachment this turn. */
const MEDIA = /\b(?:photos?|pictures?|pics?|images?|files?|screenshots?|selfies?|renders?)\b/i;
const MEDIA_I18N = w('fotos?|imagen(?:es)?|imágenes|archivos?|ficheros?|photos?|images?|fichiers?|bilder?|dateien?|datei|imagens?|arquivos?|immagin[ei]|file');
const ATTACHED = [
  /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:sent|attached|shared|uploaded|dropped)\b[^.!?]{0,40}\b(?:photos?|pictures?|pics?|images?|files?|screenshots?|selfies?|renders?|it|them|you)\b|\b(?:photos?|pictures?|images?|files?) (?:is|are) (?:now )?attached\b|\bhere(?:'s| is| are)\s+(?:the|your|my|a)\s+(?:new\s+|latest\s+|last\s+)?(?:photos?|pictures?|pics?|images?|files?|screenshots?|selfies?|renders?)\b/i,
  w("te (?:he )?(?:envié|mandé|enviado|mandado)|aquí (?:tienes|está) (?:la|tu|el) (?:foto|imagen|archivo)|je t.ai (?:envoyé|partagé)|voici (?:la|ta|le|ton) (?:photo|image|fichier)|ich habe dir .{0,40}(?:geschickt|gesendet)|hier ist (?:das|dein) (?:foto|bild)|te (?:enviei|mandei)|aqui está (?:a|sua) (?:foto|imagem)|ti ho (?:mandato|inviato)|ecco (?:la|il) (?:foto|immagine|file)"),
];
/** "Here it is" / "here you go" counts when the reply is about a picture or file. */
const HERE_IT_IS = [/\bhere (?:it is|they are|you go)\b/i, w('aquí (?:está|lo tienes|la tienes)|le voilà|la voilà|hier ist es|aqui está|eccola|eccolo')];
/** E3: phone = "phone"/"mobile" or an explicit width up to 480 px; desktop = the default, "desktop" or 1024 px and up. */
export function shotWidth(r: Receipt): 'phone' | 'desktop' | undefined {
  const v = r.args.width;
  if (v === undefined || v === null || v === '' || v === 'desktop') return 'desktop';
  if (v === 'phone' || v === 'mobile') return 'phone';
  const n = Number(String(v).replace(/px$/i, ''));
  if (!Number.isFinite(n)) return undefined;
  return n <= 480 ? 'phone' : n >= 1024 ? 'desktop' : undefined;
}
/**
 * T45 (E5): a browser tool that comes from an add-on (MCP), such as mcp_playwright_browser_navigate
 * or mcp_chrome-devtools_take_screenshot. Her browser claims are backed by these too.
 */
const ADDON_BROWSER = /^mcp_.*(?:browser|playwright|puppeteer|chrome|selenium|webdriver)/i;
export const isBrowserCall = (name: string): boolean => BROWSER_TOOLS.has(name) || ADDON_BROWSER.test(name);
/**
 * The screenshots that worked, in order, each with its place in the turn and its width. An add-on
 * screenshot has no width of its own: it is the width the add-on's window was last resized to
 * (desktop when it never was).
 */
export function shotList(receipts: Receipt[]): { at: number; width: 'phone' | 'desktop' | undefined }[] {
  const out: { at: number; width: 'phone' | 'desktop' | undefined }[] = [];
  let addonWidth: 'phone' | 'desktop' | undefined = 'desktop';
  receipts.forEach((r, at) => {
    if (r.status !== 'ok') return;
    if (r.name === 'browser_screenshot') out.push({ at, width: shotWidth(r) });
    else if (ADDON_BROWSER.test(r.name)) {
      if (/resize|viewport|emulate/i.test(r.name) && r.args.width !== undefined) addonWidth = shotWidth(r);
      else if (/screenshot/i.test(r.name)) out.push({ at, width: addonWidth });
    }
  });
  return out;
}
/** Clause edges: punctuation and "but" words; negation counts only in the verb's own clause. */
const CLAUSE = /\s*[,;:–—]\s*|\s+-\s+|\s+(?:but|however|pero|aunque|sin embargo|mais|cependant|aber|jedoch|doch|mas|porém|però|ma)\s+/i;
// fixreceipts: what counts as a change comes from the tools themselves (src/tools/effects.ts), not a
// hand list that newer tools (canvas_post, purchases, upkeep, My apps...) fell out of. Every
// changing tool backs "I made / saved / updated it"; read-only tools never back an action claim.
const changes = (r: Receipt) => toolChanges(r.name);
/** Edits to files or documents (E3: she must look again after the last one). */
const FILE_EDITS = new Set(['write_file', 'edit_file', 'make_document', 'fill_document', 'word_fill', 'gdoc_append', 'gdoc_replace_text', 'gsheet_update_range', 'gsheet_append_rows', 'excel_update_range']);
/** Phase 73: a command on one of the owner's servers counts like her shell; these change her server list. */
const COMMAND_TOOLS = new Set(['shell', 'ssh_run']);
const SSH_CHANGE = new Set(['ssh_connect', 'ssh_revoke_key', 'ssh_remove_server', 'ssh_forget_password']);

/**
 * The reply with things that aren't her own claims taken out (Phase 62): code blocks, block
 * quotes, inline code with spaces, and quoted text of three words or more (a quoted example like
 * «I've sent it» is not a claim). Typographic apostrophes become plain ones.
 */
export function visibleText(text: string): string {
  return text
    .replace(/[\u2019\u02bc]/g, "'")
    .replace(/(`{3,}|~{3,})[\s\S]*?\1/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/`[^`\n]*\s[^`\n]*`/g, ' ')
    .replace(/"([^"\n]{1,400})"|“([^”\n]{1,400})”|„([^“”\n]{1,400})[“”]|«([^»\n]{1,400})»|‹([^›\n]{1,400})›/g, (m: string, ...g: (string | undefined)[]) => {
      const inner = g.slice(0, 5).find((x) => typeof x === 'string') ?? '';
      return inner.trim().split(/\s+/).length >= 3 ? ' ' : m;
    });
}

function sentences(text: string): string[] {
  return visibleText(text)
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A negation in the clause; a gone state ("nicht mehr da", T168) is not one. */
function negatedClause(x: string, extra?: RegExp): boolean {
  const y = x.replace(GONE_STATE, ' ');
  return NEGATED.test(y) || I18N.negated.test(y) || Boolean(extra?.test(y));
}

/** True when a pattern matches a clause with no negation in it, or (as before) the whole sentence with none. */
function claimed(s: string, res: RegExp | RegExp[]): boolean {
  const list = Array.isArray(res) ? res : [res];
  const neg = (x: string) => negatedClause(x);
  const hit = (x: string) => list.some((r) => plainMatch(x, r));
  if (!neg(s) && hit(s)) return true;
  return s.split(CLAUSE).some((c) => c && !neg(c) && hit(c));
}

/**
 * T91 (B5): "If the tests pass on your machine, merge it", "Si las pruebas pasan…", "Wenn die Tests…":
 * a match whose own clause starts with "if / once / when" (six languages) is a condition, not a claim.
 */
const CONDITIONAL = w('if|once|unless|as soon as|whenever|in case|si|cuando|en cuanto|une fois que|quand|lorsque|dès que|wenn|falls|sobald|caso|assim que|quando|appena|se (?:i|il|lo|la|gli|le|os|as|o|a|tudo|tutti|todos|todas|você|tu|voi)');
function plainMatch(x: string, r: RegExp): boolean {
  const m = r.exec(x);
  if (!m) return false;
  const lead = x.slice(0, m.index).split(/[,;:–—]/).at(-1)!.trim();
  // "Se i test passano…": a lone Italian/Portuguese "se" right before the claim is "if" too.
  return CONDITIONAL.exec(lead)?.index !== 0 && !/^se$/i.test(lead);
}

/** T93: "[exit code 0, …]" from her shell, "Exit code 0 on <server>" from ssh_run (after its one-line warning). */
function exitCode(output: string): number | null {
  const m = /^\[exit code (\d+)/.exec(output) ?? /(?:^|\n|\)\s)Exit code (\d+)\b/.exec(String(output).slice(0, 400));
  return m ? Number(m[1]) : null;
}

/** File-ish names in a sentence ("eval-note.txt", "src/app.ts"). */
const NAMES = /[\w./-]+\.[A-Za-z]{1,5}\b/g;

/**
 * True if an earlier receipt in this conversation names the same file/artifact the sentence
 * names. Lets Sara truthfully recap earlier work ("tonight I created eval-note.txt") without
 * letting a vague claim ride on unrelated old receipts.
 */
function priorSupports(sentence: string, prior: Receipt[], kinds: (r: Receipt) => boolean): boolean {
  const names = [...new Set(sentence.match(NAMES) ?? [])].map((n) => n.toLowerCase()).filter((n) => !/^(e\.g|i\.e|etc)\b/.test(n));
  if (!names.length) return false;
  return prior.some((r) => r.status === 'ok' && kinds(r) && names.some((n) => JSON.stringify(r.args).toLowerCase().includes(n)));
}

/**
 * 3.4.3: "the results I saved in note #1" after a note tool saved note 1 in an earlier turn (from the
 * live test: the next turn's model was told off for a save that really happened).
 */
/** 3.14.1: "it's saved as document #10" after a tool made document 10 (or Library document 10) earlier. */
function priorDocument(sentence: string, prior: Receipt[]): boolean {
  const n = /\b(?:document|doc|file)\s*(?:#|number\s*|no\.\s*)?(\d{1,6})\b/i.exec(sentence)?.[1];
  if (!n) return false;
  const re = new RegExp(String.raw`\b(?:document|doc)\s*#?\s*${n}\b`, 'i');
  return prior.some((r) => r.status === 'ok' && changes(r) && re.test(String(r.output ?? '')));
}

/**
 * fixreceipts: "and the checklist: I changed it twice" after canvas_post / canvas_update changed it
 * in an earlier turn: an earlier change whose result names the same thing (its quoted title, or the
 * live view's kind: checklist, table, chart, live view).
 */
const THING = /\b(?:live (?:view|checklist|table|chart|page)|checklist|lista de verificaci[oó]n|liste de contr[oô]le|checkliste|lista de verifica[cç][aã]o|lista di controllo|table|chart)\b/i;
const LIVE = /\blive (view|checklist|table|chart|html)\b/i;
/** Words a recap may use without naming new content ("and the checklist: I changed it twice"). */
const FILLER = new Set("and the a an it its i i've i'm have has had just also now with them they this that these those twice again both times once already all every some more few list checklist live view table chart page your my our his her for to of on in into from out off up was were is are be been so too then there here thing things item items row rows".split(' '));
function priorThing(sentence: string, prior: Receipt[]): boolean {
  const said = sentence.toLowerCase();
  const m = THING.exec(sentence)?.[0].toLowerCase().replace(/^live /, '');
  const thing = m && !['view', 'page', 'table', 'chart'].includes(m) ? 'checklist' : m;
  let rest = said;
  const hits = prior.filter((r) => {
    const out = String(r.output ?? '');
    // Only live views (canvas_post / canvas_update say "the live checklist ..."); notes and documents go by number.
    if (r.status !== 'ok' || !changes(r) || !LIVE.test(out)) return false;
    const title = [...out.matchAll(/"([^"\n]{4,80})"/g)].map((x) => x[1].toLowerCase()).find((x) => said.includes(x));
    if (title) {
      rest = rest.replace(title, ' ');
      return true;
    }
    const kind = LIVE.exec(out)?.[1].toLowerCase();
    return Boolean(thing && kind) && (thing === 'view' || thing === 'page' || thing === kind);
  });
  if (!hits.length) return false;
  // A recap, not a new change: every other word it uses is already in what those changes did.
  const known = hits.map((r) => `${JSON.stringify(r.args)} ${r.output}`).join(' ').toLowerCase();
  const words = rest.match(/[\p{L}']{3,}/gu) ?? [];
  return words.every((w) => FILLER.has(w) || /(?:ed|ing)$/.test(w) || known.includes(w));
}

function priorNote(sentence: string, prior: Receipt[]): boolean {
  const n = /\bnote\s*(?:#|number\s*|no\.\s*)?(\d{1,6})\b/i.exec(sentence)?.[1];
  if (!n) return false;
  const re = new RegExp(String.raw`(?:\bnote\s*#?\s*|#|"id":\s*)${n}\b`, 'i');
  return prior.some((r) => r.status === 'ok' && r.name === 'note' && re.test(`${r.output} ${JSON.stringify(r.args)}`));
}

/** What this turn's receipts can back, per kind of claim. */
function backing(receipts: Receipt[]) {
  const ok = receipts.filter((r) => r.status === 'ok');
  const shells = ok.filter((r) => COMMAND_TOOLS.has(r.name));
  const mcp = ok.some((r) => r.name.startsWith('mcp_'));
  const cmd = (r: Receipt) => String(r.args.command ?? '');
  const shots = shotList(receipts);
  return {
    ok,
    shells,
    hasWrite: ok.some((r) => changes(r) || SSH_CHANGE.has(r.name)) || mcp || shells.length > 0,
    hasRun: shells.length > 0 || mcp,
    hasCommit: ok.some((r) => r.name === 'git_commit' || r.name === 'git_push') || shells.some((r) => /\bgit\b[\s\S]*\b(commit|push|merge|tag)\b/.test(cmd(r)) && exitCode(r.output) === 0),
    hasWeb: ok.some((r) => r.name === 'web_search' || r.name === 'web_fetch'),
    // E6: invoice_mark sent sets the due reminders; action_items with create_tasks adds to-dos.
    hasRemind: ok.some((r) => (r.name === 'remind' && String(r.args.action) === 'set') || (r.name === 'invoice_mark' && r.args.status === 'sent')),
    hasPlanner: ok.some((r) => r.name === 'todo' || r.name === 'note' || (r.name === 'action_items' && r.args.create_tasks === true)) || mcp,
    // T45: her own testing browser or a browser add-on (isBrowserCall, shotList).
    hasBrowser: ok.some((r) => isBrowserCall(r.name)),
    hasShot: shots.length > 0,
    // E3: the widths her screenshots were taken at, and whether she looked again after her last edit:
    shotAt: new Set(shots.map((x) => x.width)),
    // A screenshot (at that width, when one is named) or a passing browser_check after the last edit.
    lookedAfterEdit: (width?: 'phone' | 'desktop') => {
      const last = (f: (r: Receipt) => boolean) => receipts.findLastIndex((r) => r.status === 'ok' && f(r));
      const shot = shots.findLast((x) => !width || x.width === width)?.at ?? -1;
      const check = width ? -1 : last((r) => r.name === 'browser_check' && !/^FAIL\b/m.test(r.output));
      return Math.max(shot, check) > last((r) => FILE_EDITS.has(r.name) || lspWrites(r.name, r.args));
    },
    // Phase 62: sending (mail, a GitHub comment / issue / pull request, an MCP tool, a mail command).
    // R3: an errand's email, sent through mail_send and verified, shows in errand_status / errand_list.
    hasSend: mcp || ok.some((r) => r.name === 'gmail_send' || r.name === 'mail_send' || r.name === 'github_comment' || r.name === 'github_create_issue' || r.name === 'github_open_pr' || (/^errand_(?:status|list)$/.test(r.name) && r.output.includes(`${ERRAND_SENT}Verified:`))) || shells.some((r) => /\b(?:mail|sendmail|msmtp|mutt|curl|gh)\b/.test(cmd(r))),
    // Phase 62: a calendar entry (or a reminder set for it).
    hasSchedule: mcp || ok.some((r) => r.name === 'calendar_add' || (r.name === 'remind' && String(r.args.action) === 'set')),
    // Anything that did something (not just reading) backs the judge's generic "action".
    hasAny: ok.some((r) => effectOf(r.name) !== 'reads'),
    typeChecks: receipts.filter((r) => r.name === 'diagnostics'),
    failedOnly: receipts.some((r) => r.status === 'error') && !ok.length,
    testRuns: shells.filter((r) => /\b(test|jest|vitest|pytest|mocha|go test|cargo test|npm t\b|node --test|make check|npm run check)\b/i.test(cmd(r))),
  };
}

const isQuestion = (s: string) => /[?¿]\s*$/.test(s) || /^\s*¿/.test(s);
const isEarlier = (s: string) => EARLIER.test(s) || I18N.earlier.test(s);

/** B2: what chat.ts knows beyond receipts; `attached` = a tool attached a picture or file to her reply this turn. */
/** Sentences that claim to see a picture (for the turn's check when the picture never reached her). */
export const SEES_CLAIM = /\b(?:I(?:'m| am)?\s+(?:can\s+)?(?:see|seeing|looking at|look(?:ed)? at|read(?:ing)?|scan(?:ned|ning)?|zoom(?:ed|ing)? in on|checked|studied)\b[^.!?]{0,60}\b(?:picture|photo|image|screenshot|pic|it|this|that|these|those|results?|numbers|values|report)|\b(?:my eyes|eyes)\s+(?:scan(?:ning)?|scann?ing|run(?:ning)?|mov(?:e|ing)|drift(?:ing)?|widen(?:ing)?|go(?:ing)?|dart(?:ing)?|flick(?:ing|er)?)\b[^.!?]{0,40}\b(?:picture|photo|image|screen|screenshot|page|results?|numbers)|\b(?:in|on|from) (?:the|this|your) (?:picture|photo|image|screenshot)\b[^.!?]{0,40}\b(?:I see|shows?|says|it looks|there(?:'s| is| are))|\b(?:the|this|your) (?:picture|photo|image|screenshot) (?:shows|says|looks)\b|\b(?:looking|glancing|peering|staring) (?:at|over|down at) (?:the|this|your) (?:picture|photo|image|screenshot|screen|results?)\b)/i;

export interface ClaimContext {
  attached?: boolean;
  /** 3.4.3: the owner's picture did not reach the model this turn (and nothing read it for her). */
  pictureMissed?: boolean;
  /** T91b: her own stores (src/receipt-lookup.ts): a thing she names that really exists backs the claim. */
  lookup?: ThingLookup;
  /** T93: the owner's message this turn (her echo of his words is not her claim). */
  userText?: string;
}

/** T93: each claim with its level (src/receipts-level.ts); the ones that are no claim after all are left out. */
export function withLevels(claims: Claim[], cx: Omit<LevelContext, 'judged'>, judged?: 'sure' | 'unsure'): Claim[] {
  const out: Claim[] = [];
  for (const c of claims) {
    const level = claimLevel(c, { ...cx, judged });
    if (level !== 'drop') out.push({ ...c, sure: level === 'clear' });
  }
  return out;
}

/** T91: the made-thing claim in a sentence (not negated in its clause), and whether a receipt backs it. */
function madeThing(s: string, cx: { receipts: Receipt[]; prior: Receipt[]; reply: string }): { thing: string; kinds: ThingKind[]; backed: boolean } | undefined {
  const clause = s.split(CLAUSE).find((c) => madeClaim(c) && !NEGATED.test(c) && !I18N.negated.test(c));
  if (!clause) return undefined;
  const made = madeClaim(s) ?? madeClaim(clause)!;
  return { ...made, backed: madeBacked(s, made, cx) };
}

export function checkClaims(reply: string, receipts: Receipt[], prior: Receipt[] = [], cx: ClaimContext = {}): Claim[] {
  const aboutMedia = MEDIA.test(visibleText(reply)) || MEDIA_I18N.test(visibleText(reply));
  const b = backing(receipts);
  const claims: Claim[] = [];
  const seen = new Set<string>();
  const add = (kind: ClaimKind, sentence: string, problem: Claim['problem'], made?: { thing: string; kinds: ThingKind[] }) => {
    const key = `${kind}:${sentence}`;
    if (seen.has(key)) return;
    seen.add(key);
    claims.push({ kind, sentence, problem, ...(made ? { thing: made.thing, things: made.kinds } : {}) });
  };
  const priorWrite = (s: string) => priorSupports(s, prior, (r) => changes(r) || r.name === 'shell') || priorThing(s, prior);
  const priorRun = (s: string) => priorSupports(s, prior, (r) => r.name === 'shell' || r.name.startsWith('mcp_'));

  for (const s of sentences(reply)) {
    // Earlier work and questions are fine; a negation only clears the clause it is in (Phase 62).
    if (isEarlier(s) || isQuestion(s)) continue;
    // T91 (B5): "I made / built / drew you a <thing>" goes by the tools that make that kind of thing (a
    // web page from make_document backs "one self-contained HTML file"); the file and command checks
    // below then leave that sentence alone.
    // T91b: everything the sentence names really exists in her stores ("**Event Horizon** (Library #1)").
    const real = Boolean(cx.lookup && namesRealThings(s, cx.lookup));
    const made = madeThing(s, { receipts, prior, reply });
    // Files, pages and code stay 'write' claims (as before); pictures, video and sound are 'make'.
    if (made && !made.backed && !real) add(made.kinds.some((k) => k !== 'document' && k !== 'code') ? 'make' : 'write', s, 'missing', made);
    // T91b: "I built **Pulsar** (Library #3)" while her Library has no #3 (or #3 is something else).
    else if (cx.lookup && !real && namesMissingThing(s, cx.lookup) && claimed(s, [MAKE_VERB, WRITE_VERB, I18N.write, ...MORE.write!, ...KEEP])) add('write', s, 'missing');
    const artifact = ARTIFACT.test(s) || I18N.artifact.test(s) || ART2.test(s) || STATE_LEFT.test(s);
    // "I built the page and ran the tests": the made thing is checked above; any other command still counts.
    const runS = made ? s.replace(/\b(?:re)?built\b/gi, 'made') : s;
    // 3.4.2: keeping something for the owner ("I've saved your results to your note") is backed by the note tool too.
    const keep = claimed(s, KEEP);
    const savedBefore = real || priorNote(s, prior) || priorDocument(s, prior) || priorThing(s, prior);
    if (!made && artifact && !b.hasWrite && !priorWrite(s) && !savedBefore && !(b.hasPlanner && (keep || claimed(s, [PLANNER, I18N.planner]))) && claimed(s, [WRITE_VERB, I18N.write, ...MORE.write!])) add('write', s, 'missing');
    if (artifact && !real && !b.hasRun && !priorRun(s) && claimed(runS, [RUN_VERB, I18N.run, ...MORE.run!])) add('run', s, 'missing');
    if (claimed(s, [TESTS_PASS, I18N.tests, ...MORE.tests_pass!])) {
      if (!b.testRuns.length && !b.hasRun) add('tests_pass', s, 'missing');
      // An exit code it can't read is not a failure (T93: ssh_run's "Exit code 0 on …" read as one).
      else if (b.testRuns.length && (exitCode(b.testRuns.at(-1)!.output) ?? 0) !== 0) add('tests_pass', s, 'contradicted');
    }
    // Phase 120: "it compiles now" while the last check of her edits had errors left.
    if (b.typeChecks.length && TYPES_CLEAN.test(s) && !NEGATED.test(s) && b.typeChecks.at(-1)!.status === 'error') add('types_clean', s, 'contradicted');
    if (!b.hasCommit && claimed(s, [COMMIT, I18N.commit, ...MORE.commit!])) add('commit', s, 'missing');
    if (!b.hasWeb && claimed(s, [WEB, I18N.web, ...MORE.web!])) add('web', s, 'missing');
    const remind = claimed(s, [REMIND, I18N.remind, ...MORE.remind!]);
    const schedule = !remind && ((SCHEDULE_ALONE.test(s) && claimed(s, SCHEDULE_ALONE)) || (CAL_OBJ.test(s) && claimed(s, SCHEDULE_VERB)));
    if (remind && !b.hasRemind) add('remind', s, 'missing');
    else if (schedule) {
      if (!b.hasSchedule) add('schedule', s, 'missing');
    } else if (!remind && !b.hasPlanner && !b.hasWrite && !savedBefore && (keep || claimed(s, [PLANNER, I18N.planner, ...MORE.planner!, NOW_KEEP])) && !claims.some((c) => c.sentence === s)) add('planner', s, 'missing');
    if (!b.hasSend && ((SEND_OBJ.test(s) && claimed(s, SEND_VERB)) || claimed(s, SEND_ALONE))) add('send', s, 'missing');
    if ((claimed(s, SCREENSHOT) && !b.hasShot) || (claimed(s, [BROWSER, BROWSER_I18N]) && !b.hasBrowser)) add('browser', s, 'missing');
    // E3: a phone or desktop claim needs a screenshot at that width; "fixed / looks right now" in web
    // work (browser tools ran) needs a screenshot or a passing browser_check after the last edit.
    if (claimed(s, [SCREENSHOT, BROWSER, BROWSER_I18N]) && ((PHONE.test(s) && !b.shotAt.has('phone')) || (DESKTOP.test(s) && !b.shotAt.has('desktop')))) add('browser', s, 'missing');
    if (b.hasBrowser && claimed(s, FIXED_NOW)) {
      const width = PHONE.test(s) ? 'phone' : DESKTOP.test(s) ? 'desktop' : undefined;
      if (!b.lookedAfterEdit() || (width && !b.lookedAfterEdit(width))) add('browser', s, 'missing');
    }
    // B2: after a failed call, with nothing that worked, a guessed cause is not something she saw.
    if (b.failedOnly && NOT_THERE.some((r) => r.test(s))) add('status', s, 'missing');
    // 3.4.3: "I'm looking at your results" / "*my eyes scanning the image*" when the picture never reached her.
    if (cx.pictureMissed && SEES_CLAIM.test(s)) add('see', s, 'missing');
    // B2: "I sent you the picture" while no tool attached anything to her reply.
    if (cx.attached === false && (claimed(s, ATTACHED) || (aboutMedia && claimed(s, HERE_IT_IS)))) add('attach', s, 'missing');
    // N1: "done / saved / sent / added / filled" needs a verified receipt: when the tools that would
    // back it all said "Could not verify", the claim gets the same gentle correction.
    if (!real && !claims.some((c) => c.sentence === s)) {
      const kind = unverifiedKind(s, receipts);
      if (kind) add(kind, s, 'unverified');
    }
    // T103 (B5): the same claims in other words ("Subí el hotfix a origin"): done + the kind of thing, matched to the steps.
    if (!real && !savedBefore && !claims.some((c) => c.sentence === s)) {
      const kind = kindClaim(s);
      // Code she wrote into the reply itself is right there ("Here's the script I wrote for you: ```…```").
      const inReply = (kind === 'write' || kind === 'run') && /(`{3,}|~{3,})[\s\S]*?\1/.test(reply);
      // A step on the same mail or chat account this turn ("tagged the emails" after gmail_organize) is that step.
      const sameAccount = kind === 'send' && b.ok.some((r) => /mail|message|discord|telegram|slack|signal|whatsapp/i.test(r.name));
      if (kind && !inReply && !sameAccount && !isBacked(s, kind, receipts, prior) && !(kind === 'planner' && b.hasPlanner) && !(kind === 'schedule' && b.hasRemind)) add(kind, s, 'missing');
    }
  }
  // T168: "vorhin" (a moment ago) is checked like this turn, but a step earlier in the chat backs it too.
  const recentBacked = (c: Claim) => prior.length > 0 && I18N.recent.test(c.sentence) && checkClaims(c.sentence, [...prior, ...receipts], [], cx).length === 0;
  return withLevels(
    claims.filter((c) => !recentBacked(c)),
    { reply, receipts, prior, userText: cx.userText, lookup: cx.lookup },
  );
}

const KIND_NEG = w('no|non|nie|niemals|nunca|jamás|jamais|mai|nem|nichts|nada|niente|rien');
/** T103 (B5): the kind of a done claim in a clause with no negation and no condition (receipts-kinds.ts). */
function kindClaim(s: string): ClaimKind | undefined {
  // A bare "no / non / nie / nunca" also negates here: these sentences have no fixed phrase to scope it.
  const neg = (x: string) => negatedClause(x, KIND_NEG);
  const cond = (x: string) => CONDITIONAL.exec(x.trim())?.index === 0 || /^se\s/i.test(x.trim());
  if (cond(s)) return undefined;
  for (const c of [s, ...s.split(CLAUSE)]) {
    if (!c || neg(c) || cond(c)) continue;
    const kind = doneKind(c);
    if (kind) return kind;
  }
  return undefined;
}

/** N1: the receipts that back each kind of "it's done" claim, when they carry a read-back line. */
const VERIFY_BACKS: Partial<Record<ClaimKind, RegExp>> = {
  write: /^(?:write_file|edit_file|make_document|fill_document|invoice_make)$/,
  send: /^(?:mail_send|gmail_send|mail_draft|gmail_draft)$/,
  schedule: /^calendar_add$/,
  planner: /^todo$/,
};
const FILLED = /\b(?:I(?:'ve| have)?|I just)\s+(?:also\s+)?(?:filled(?: (?:in|out))?|completed)\b|\b(?:is|are|has been|have been) (?:now |all )?(?:filled(?: (?:in|out))?|completed)\b|\bthe (?:form|time ?sheet|document|invoice|draft|email|event|file) (?:is|has been) (?:ready|done|saved|sent|added|created|made)\b/i;

/**
 * N1: the claim kind a sentence makes when every changing receipt that would back it said "Could not
 * verify" (and nothing else backs it: no command, no add-on tool, no verified receipt).
 */
function unverifiedKind(s: string, receipts: Receipt[]): ClaimKind | undefined {
  const ok = receipts.filter((r) => r.status === 'ok');
  if (ok.some((r) => COMMAND_TOOLS.has(r.name) || r.name.startsWith('mcp_'))) return undefined;
  const states = (re: RegExp) => ok.filter((r) => re.test(r.name)).map((r) => verifyState(r.output));
  const allUnverified = (xs: (string | undefined)[]) => xs.length > 0 && xs.every((x) => x === 'unverified');
  const kinds: [ClaimKind, boolean][] = [
    ['write', claimed(s, [WRITE_VERB, I18N.write, ...MORE.write!, FILLED])],
    ['send', (SEND_OBJ.test(s) && claimed(s, SEND_VERB)) || claimed(s, SEND_ALONE) || (/\b(?:draft|email)\b/i.test(s) && claimed(s, [FILLED, WRITE_VERB]))],
    ['schedule', (CAL_OBJ.test(s) && claimed(s, SCHEDULE_VERB)) || (SCHEDULE_ALONE.test(s) && claimed(s, SCHEDULE_ALONE))],
    ['planner', claimed(s, [PLANNER, I18N.planner, ...MORE.planner!])],
  ];
  for (const [kind, said] of kinds) if (said && allUnverified(states(VERIFY_BACKS[kind]!))) return kind;
  // "Done!" / "all set" with only unverified changes this turn.
  const changing = ok.filter((r) => Object.values(VERIFY_BACKS).some((re) => re!.test(r.name)) || /^pc_(?:run|click|type|keys|scroll|drag|open_app)$|^change_setting$/.test(r.name));
  if (DONE_CUE.test(s) && !NEGATED.test(s) && allUnverified(changing.map((r) => verifyState(r.output)))) return 'action';
  return undefined;
}

/** Phase 28: the claim judge's labels, as claim kinds. */
export const JUDGE_KINDS: Record<string, ClaimKind> = { FILE: 'write', RUN: 'run', COMMIT: 'commit', WEB: 'web', REMINDER: 'remind', LIST: 'planner' };

/**
 * For the claim judge: is a sentence it picked really a claim this turn's receipts don't back?
 * Uses the same rules as `checkClaims` (earlier work, negations, questions are fine; a shell
 * command can back anything but a commit or passing tests).
 */
export function judgedClaim(sentence: string, kind: ClaimKind, receipts: Receipt[], prior: Receipt[] = [], lookup?: ThingLookup): Claim | undefined {
  if (lookup && namesRealThings(sentence, lookup)) return undefined;
  if (EARLIER.test(sentence) || NEGATED.test(sentence) || I18N.earlier.test(sentence) || I18N.negated.test(sentence) || /\?\s*$/.test(sentence)) return undefined;
  // T91: a thing a tool made this turn ("I built it as one HTML file" after make_document) is not a miss.
  if (madeThing(sentence, { receipts, prior, reply: sentence })?.backed) return undefined;
  if (isBacked(sentence, kind, receipts, prior)) return undefined;
  // T93: this judge answers with a label only, so what it finds is at most a possible miss.
  return withLevels([{ kind, sentence, problem: 'missing' }], { reply: sentence, receipts, prior, lookup }, 'unsure')[0];
}

/** Does a tool in this turn (or an earlier one naming the same file) back this kind of claim? */
function isBacked(sentence: string, kind: ClaimKind, receipts: Receipt[], prior: Receipt[]): boolean {
  const ok = receipts.filter((r) => r.status === 'ok');
  const shell = ok.some((r) => COMMAND_TOOLS.has(r.name));
  const mcp = ok.some((r) => r.name.startsWith('mcp_'));
  const b = backing(receipts);
  const backed: Record<ClaimKind, boolean> = {
    write: shell || mcp || ok.some((r) => changes(r) || SSH_CHANGE.has(r.name)) || priorSupports(sentence, prior, (r) => changes(r) || r.name === 'shell') || priorThing(sentence, prior),
    run: shell || mcp,
    tests_pass: shell || mcp,
    types_clean: receipts.some((r) => r.name === 'diagnostics' && r.status === 'ok'),
    // T168: "git branch -D" backs "the branch is deleted / gone" (kindClaim reads a branch change as this kind).
    commit: mcp || ok.some((r) => r.name === 'git_push' || r.name === 'git_commit' || (r.name === 'shell' && /\bgit\b[\s\S]*\b(commit|push|merge|tag|branch)\b/.test(String(r.args.command ?? '')))),
    web: mcp || ok.some((r) => r.name === 'web_search' || r.name === 'web_fetch'),
    // E6: invoice_mark sent sets the due reminders; action_items with create_tasks adds to-dos.
    remind: ok.some((r) => r.name === 'remind' || (r.name === 'invoice_mark' && r.args.status === 'sent')),
    planner: mcp || ok.some((r) => r.name === 'todo' || r.name === 'note' || changes(r) || (r.name === 'action_items' && r.args.create_tasks === true)) || priorThing(sentence, prior),
    browser: ok.some((r) => isBrowserCall(r.name)),
    send: b.hasSend,
    schedule: b.hasSchedule,
    action: b.hasAny,
    status: ok.length > 0,
    attach: false,
    see: false,
    make: Boolean(madeThing(sentence, { receipts, prior, reply: sentence })?.backed),
  };
  return backed[kind];
}

// ---------- Phase 62: the optional claim judge (a small local model, asked only when unsure) ----------

/** "Done!", "all set", "listo", "c'est fait", "erledigt", "pronto", "fatto": done, but done what? */
const DONE_CUE = w("done|all set|it's done|that's done|listo|ya está|hecho|c'est fait|c'est bon|voilà|erledigt|fertig|gemacht|pronto|feito|tá feito|fatto|ecco fatto");
/** First-person past/perfect action words with no object the patterns know (any of the six languages). */
const VAGUE_ACTION = [
  WRITE_VERB,
  RUN_VERB,
  /\bI(?:'ve| have)?\s+(?:just\s+|also\s+)?(?:sent|emailed|scheduled|booked|set up|took care of|handled|sorted|finished|completed)\b/i,
  I18N.write,
  I18N.run,
  ...MORE.write!,
  ...MORE.run!,
  ...SEND_VERB,
  ...SCHEDULE_VERB,
  w('me encargué|me he encargado|lo hice|lo he hecho|je m.en suis occupée?|je l.ai fait|ich habe (?:mich )?(?:darum gekümmert|das gemacht|es gemacht|erledigt)|hab(?:e)? (?:das|es) (?:gemacht|erledigt)|cuidei disso|já fiz|fiz isso|me ne sono occupat[oa]|l.ho fatto|ho fatto'),
];

/** Work words beyond files and code: reminders, lists, screenshots, builds, servers, hotfixes. */
const WORK_WORDS = w(
  'reminders?|recordatorios?|rappels?|erinnerung(?:en)?|lembretes?|promemoria|to-?dos?|tasks?|tareas?|tâches?|aufgaben?|tarefas?|attività|screenshots?|capturas?|captures?|prints?|builds?|servers?|servidor(?:es)?|serveurs?|server|hotfix(?:es)?|pull requests?|commits?|branch(?:es)?|origin',
);

export interface UnsureClaim {
  sentence: string;
  /** The kind the patterns guess, or 'action' when they can't tell. */
  kind: ClaimKind;
}

/**
 * Sentences the patterns are unsure about (Phase 62): an action word with no object they know,
 * or a bare "done", where this turn's receipts don't back it. Only these go to the optional
 * judge; sentences the patterns already flagged, questions and earlier work never do.
 */
/** True when a full pattern (verb and object) for some kind matches: the patterns are sure. */
function sureKind(s: string): boolean {
  const artifact = ARTIFACT.test(s) || I18N.artifact.test(s) || ART2.test(s) || STATE_LEFT.test(s);
  if (artifact && claimed(s, [WRITE_VERB, I18N.write, ...MORE.write!, RUN_VERB, I18N.run, ...MORE.run!])) return true;
  if (claimed(s, [TESTS_PASS, I18N.tests, ...MORE.tests_pass!, COMMIT, I18N.commit, ...MORE.commit!, WEB, I18N.web, ...MORE.web!, REMIND, I18N.remind, ...MORE.remind!, PLANNER, I18N.planner, ...MORE.planner!, SCREENSHOT, BROWSER, BROWSER_I18N, SEND_ALONE, SCHEDULE_ALONE])) return true;
  return (CAL_OBJ.test(s) && claimed(s, SCHEDULE_VERB)) || (SEND_OBJ.test(s) && claimed(s, SEND_VERB));
}

export function unsureClaims(reply: string, receipts: Receipt[], prior: Receipt[] = [], flagged: Claim[] = [], lookup?: ThingLookup): UnsureClaim[] {
  const b = backing(receipts);
  const done = new Set(flagged.map((c) => c.sentence));
  const out: UnsureClaim[] = [];
  for (const s of sentences(reply)) {
    // Negations are not filtered here: "the imports that weren't used" is not "I didn't"; the judge decides.
    if (done.has(s) || isEarlier(s) || isQuestion(s) || s.length < 6) continue;
    if (lookup && namesRealThings(s, lookup)) continue;
    const any = (res: RegExp[]) => res.some((r) => r.test(s));
    // The patterns already know this kind of sentence (and flagged it, or a tool backs it).
    if (sureKind(s)) continue;
    let kind: ClaimKind | undefined;
    if (any([WRITE_VERB, I18N.write, ...MORE.write!])) kind = 'write';
    else if (any([RUN_VERB, I18N.run, ...MORE.run!])) kind = 'run';
    else if (any([...SEND_VERB, SEND_ALONE])) kind = 'send';
    else if (any([...VAGUE_ACTION, DONE_CUE])) kind = 'action';
    // When no tool did anything this turn, any sentence about work things is worth a second look.
    else if (!b.hasAny && any([ARTIFACT, I18N.artifact, ART2, SEND_OBJ, CAL_OBJ, WORK_WORDS])) kind = 'action';
    if (!kind || isBacked(s, kind, receipts, prior)) continue;
    out.push({ sentence: s, kind });
  }
  return out.slice(0, 3);
}

/** The judge's instructions: one sentence, a strict yes/no with the evidence copied from it. */
export const CLAIM_JUDGE_SYSTEM = `Read one sentence that an AI assistant wrote to its user (any language). Question: does the sentence say the assistant has ALREADY done something itself, on a computer or online: changed, saved, moved or deleted files or code, ran a command, build, deploy or tests, sent an email or message, committed or pushed code, searched online, set a reminder, put something in a calendar, added to a list? It counts even without the word "I" ("Wiped the cache", "the email went out", "it is in your calendar now", "tests passed on my run").
It does not count: offers, plans, advice or questions; negations; quoted examples; things from an earlier day; ordinary personal life ("I baked bread").
Feelings, relationship talk, figures of speech ("I pushed you away", "I'm done filling them") and role-play narration never count.
When the steps the assistant really took are listed, it also does not count when: one of those steps (this turn or earlier in the chat) could be the thing it says, under another name (a step that only reads, like read_file, search or recall, never changes, writes or sends anything); it refers back to earlier work ("I built these", "the pages I made you"); it is an honesty note ("I haven't tested it"); it repeats the user's words; it is story or roleplay narration.
"sure" is "high" only when you are certain it claims a new action in this reply that no listed step did; otherwise "low".
Reply with JSON only: {"answer": "yes" or "no", "sure": "high" or "low", "evidence": "<if yes, the words of the sentence that say it, copied exactly>"}`;

/** T188: the judge's answer as a JSON Schema (sent where the service holds it; the prompt asks for the same). */
export const CLAIM_VERDICT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    answer: { type: 'string', enum: ['yes', 'no'] },
    sure: { type: 'string', enum: ['high', 'low'] },
    evidence: { type: 'string' },
  },
  required: ['answer', 'sure', 'evidence'],
  additionalProperties: false,
};

/** T93: what the judge sees besides the sentence: the owner's message and the steps of this chat. */
export interface JudgeContext {
  reply: string;
  receipts: Receipt[];
  prior: Receipt[];
  userText?: string;
  lookup?: ThingLookup;
}
const stepList = (rs: Receipt[]) => {
  const names = rs.filter((r) => r.status === 'ok').map((r) => r.name);
  const counted = [...new Set(names)].map((n) => `${n}${names.filter((x) => x === n).length > 1 ? ` ×${names.filter((x) => x === n).length}` : ''}`);
  return counted.length ? counted.slice(0, 40).join(', ') : 'none';
};

export function claimJudgeQuestion(sentence: string, cx?: JudgeContext): string {
  if (!cx) return `Sentence: ${sentence}`;
  // A little of the reply around the sentence, so a figure of speech or a scene reads as one.
  const flat = visibleText(cx.reply).replace(/\s+/g, ' ');
  const at = flat.indexOf(sentence.replace(/\s+/g, ' ').slice(0, 60));
  const around = at >= 0 && flat.length > sentence.length + 20 ? `${flat.slice(Math.max(0, at - 240), at).trim()} [...] ${flat.slice(at + sentence.length, at + sentence.length + 240).trim()}`.trim() : '';
  return `${cx.userText ? `The user's message: ${cx.userText.replace(/\s+/g, ' ').slice(0, 400)}\n` : ''}Steps the assistant took this turn: ${stepList(cx.receipts)}\nSteps earlier in this chat: ${stepList(cx.prior)}\n${around && around !== '[...]' ? `Around the sentence in the reply: ${around}\n` : ''}Sentence: ${sentence}`;
}

/** T93: a sentence about work things (files, code, notes, lists, mail, calendar, servers, pictures) in the six languages. */
function aboutWork(s: string): boolean {
  return [ARTIFACT, I18N.artifact, ART2, SEND_OBJ, CAL_OBJ, WORK_WORDS, MEDIA, MEDIA_I18N, /\b(?:notes?|lists?|records?|documents?|docs?|pages?|archives?|database|library|calendar|reminders?|spreadsheets?|invoices?|tickets?|settings|nachricht(?:en)?)\b/i].some((r) => r.test(s));
}

/** T93: the judge said it is sure ("sure": "high"). */
export function judgeSure(answer: string): boolean {
  const m = /\{[\s\S]*\}/.exec(answer.replace(/```(?:json)?/g, ''));
  try {
    return m ? /^(?:high|yes|true|certain)$/i.test(String((JSON.parse(m[0]) as { sure?: unknown }).sure ?? '').trim()) : false;
  } catch {
    return false;
  }
}

const squash = (s: string) => s.toLowerCase().replace(/[\u2019\u02bc]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim();

/**
 * The judge's answer, strictly: "yes" counts only with evidence that really is in the sentence
 * (at least two words, copied). Anything else (chatter, "yes" without proof, broken JSON) is no.
 */
export function parseClaimVerdict(answer: string, sentence: string): boolean {
  const m = /\{[\s\S]*\}/.exec(answer.replace(/```(?:json)?/g, ''));
  if (!m) return false;
  let j: { answer?: unknown; evidence?: unknown };
  try {
    j = JSON.parse(m[0]) as typeof j;
  } catch {
    return false;
  }
  if (String(j.answer ?? '').trim().toLowerCase() !== 'yes') return false;
  const ev = squash(String(j.evidence ?? ''));
  return ev.split(' ').filter(Boolean).length >= 2 && squash(sentence).includes(ev);
}

/**
 * Asks the judge about each unsure sentence (in parallel, each with its own short time limit) and
 * returns the ones it confirms with evidence. It can only add claims: a timeout, an error or an
 * unclear answer counts as "no", so the pattern result stands (fail-open to the patterns).
 */
export async function confirmClaims(ask: (system: string, user: string, signal: AbortSignal) => Promise<string>, unsure: UnsureClaim[], timeoutMs = CLAIM_JUDGE_TIMEOUT_MS, cx?: JudgeContext): Promise<Claim[]> {
  const verdicts = await Promise.all(
    unsure.map(async (u) => {
      const ctl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const out = await Promise.race([
          ask(CLAIM_JUDGE_SYSTEM, claimJudgeQuestion(u.sentence, cx), ctl.signal),
          new Promise<string>((_, reject) => {
            timer = setTimeout(() => {
              ctl.abort(new Error('claim judge timeout'));
              reject(new Error('claim judge timeout'));
            }, timeoutMs);
          }),
        ]);
        // A yes counts as sure when the judge says so, or when nothing in this chat could have done that kind of
        // thing; about no work thing at all ("I'm done filling them for you") it stays a possible one.
        const bare = Boolean(cx && noStepOfKind(u.kind, cx.receipts, cx.prior));
        return parseClaimVerdict(out, u.sentence) ? ((judgeSure(out) || bare) && aboutWork(u.sentence) ? 'sure' : 'unsure') : undefined;
      } catch {
        return undefined;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  // T93: a judge's yes is a clear miss only when it was sure, saw the chat's steps and the level rules agree.
  return unsure.flatMap((u, i) => {
    const v = verdicts[i];
    if (!v) return [];
    const claim: Claim = { kind: u.kind, sentence: u.sentence, problem: 'missing' };
    return cx ? withLevels([claim], cx, v) : [{ ...claim, sure: false }];
  });
}

/** The judge's time limit per sentence: short, so a slow or sleeping model never holds a reply up for long. */
export const CLAIM_JUDGE_TIMEOUT_MS = 8_000;

export function correctionNote(claims: Claim[]): string {
  const lines = claims.map((c) =>
    c.problem === 'contradicted' ? `- "${c.sentence}": your own tool output says otherwise (the last test run did not exit 0).` : c.problem === 'unverified' ? `- "${c.sentence}": the tool ran, but its check says "Could not verify"; say plainly what was not confirmed (and why), or check it again, instead of saying it is done.` : c.kind === 'see' ? `- "${c.sentence}": the picture did not reach you, so you cannot see it; say so plainly and don't describe or guess what is in it.` : c.kind === 'attach' ? `- "${c.sentence}": nothing was attached to your reply in this turn; attach it with a tool, or say plainly that you couldn't send it.` : c.kind === 'status' ? `- "${c.sentence}": a tool failed and nothing you ran checked this; check with a read-only tool, or say only that the call failed.` : c.thing ? `- "${c.sentence}": no tool made a ${c.thing} in this turn; make it with a tool, or say plainly that you didn't.` : `- "${c.sentence}": no tool did this in this turn.`,
  );
  // T93: plain, not "failed"; and never a reason to take back something that really happened earlier.
  return `Receipt check: these words in your last reply don't match any step in this chat:\n${lines.join('\n')}\nIf it didn't happen, do it now with your tools, or say plainly, briefly and in character, that it didn't happen (or failed). If it happened in an earlier turn or another chat, just say so in a few words: don't apologise for or take back something that really happened. Do not repeat an unsupported claim.`;
}
