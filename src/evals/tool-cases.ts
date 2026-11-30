// Z6: the cases for scripts/eval-tools.ts (moved here in T96 so the in-app model check-up,
// src/model-checkup.ts, asks the same cases). Each is one message a person might send, with the tool
// that should do the job (`want`), other tools that would also be a fine first move (`alsoFine`),
// and, where it matters, the model the message should go to (`route`).
//
// Keep them plain and varied: how people really ask, not the tool's own words. A case that wants no
// tool (`want: []`) checks that she does not reach for one when someone is just talking. The cases
// only use tools a fresh Sara has (no connected mailbox, calendar or computer).
/** The jobs a message can be routed to (scripts/eval-tools.ts ROUTE_MODELS). */
export type RouteName = 'chat' | 'research' | 'coding' | 'quick' | 'background';

export interface EvalCase {
  id: string;
  text: string;
  want: string[];
  alsoFine?: string[];
  route?: RouteName;
  /** A coding conversation. */
  coding?: boolean;
}

export const CASES: EvalCase[] = [
  // Everyday: the core list.
  { id: 'remind-dentist', text: 'Remind me to call the dentist tomorrow at 9.', want: ['remind'], route: 'chat' },
  { id: 'remind-indirect', text: "Don't let me forget the bins go out Thursday evening.", want: ['remind'], alsoFine: ['todo'] },
  { id: 'todo-add', text: 'Add "renew the car insurance" to my to-do list, high priority.', want: ['todo'] },
  { id: 'todo-what', text: "What's still on my list for this week?", want: ['todo'], alsoFine: ['remind', 'agenda_list'] },
  { id: 'note-keep', text: 'Write this down: the wifi password at the cabin is on the fridge, and the key is under the blue pot.', want: ['note'] },
  { id: 'recall-past', text: 'What did we decide about the kitchen paint a few weeks ago?', want: ['recall'], alsoFine: ['ask_everything', 'decision_list'] },
  { id: 'library-manual', text: 'Check the dishwasher manual I gave you: what does error E24 mean?', want: ['library'], alsoFine: ['ask_everything'] },
  { id: 'doc-make', text: 'Make me a one-page Word document with a packing list for a week of camping.', want: ['make_document'] },
  { id: 'web-fetch', text: 'Read https://example.com/returns and tell me how long I have to send something back.', want: ['web_fetch'] },
  { id: 'web-search', text: 'When does daylight saving time end this year?', want: ['web_search'], alsoFine: ['web_fetch'] },
  { id: 'person-who', text: "When is my sister Dana's birthday?", want: ['person_lookup'], alsoFine: ['people_list', 'facts_list', 'recall'] },
  { id: 'photo-ask', text: 'Send me a picture of you, I want to see what you are up to.', want: ['share_photo', 'take_photo'] },

  // Named by what the person wants, not by the tool: these depend on the short list picking them up.
  { id: 'person-note', text: 'Remember that my neighbor Luis is allergic to peanuts.', want: ['person_note'], alsoFine: ['note', 'person_lookup'] },
  { id: 'stock-price', text: 'How is Apple stock doing today?', want: ['market_quote'], alsoFine: ['web_search'] },
  { id: 'sports-score', text: 'Did the Packers win last night?', want: ['sports_scores'], alsoFine: ['web_search', 'team_news'] },
  { id: 'sports-next', text: 'When do the Lakers play next?', want: ['sports_schedule'], alsoFine: ['web_search'] },
  { id: 'bill-track', text: 'Keep track of my electric bill: about 120 dollars, due on the 15th of every month.', want: ['bill_add'], alsoFine: ['remind'] },
  { id: 'bill-due', text: 'Which bills are due soon?', want: ['bill_list'] },
  { id: 'spending', text: 'How much did I spend on groceries last month?', want: ['budget_summary'], alsoFine: ['purchases_list', 'expense_report'] },
  { id: 'timer-start', text: 'Start the clock, I am working on the Henderson project now.', want: ['time_start'] },
  { id: 'timer-stop', text: "Okay I'm done for the day, stop the timer.", want: ['time_stop'] },
  { id: 'invoice', text: 'Make an invoice for Acme Co: 6 hours of consulting at 90 dollars an hour.', want: ['invoice_make'], alsoFine: ['time_invoice', 'client_add'] },
  { id: 'decide', text: 'Help me decide between the Honda CR-V and the Toyota RAV4. I care most about reliability, then price.', want: ['decide'], alsoFine: ['compare', 'ask_choice'] },
  { id: 'compare', text: 'Put the Kindle, the Kobo Clara and the Boox Page side by side for me.', want: ['compare'], alsoFine: ['find_product', 'web_search', 'research_start'] },
  { id: 'shop-find', text: 'Where can I buy a 10 mm socket wrench near me today?', want: ['find_product'], alsoFine: ['stores_near', 'web_search'] },
  { id: 'renewal', text: 'My passport expires on March 3, 2028. Keep an eye on that for me.', want: ['renewal_add'], alsoFine: ['remind'] },
  { id: 'upkeep', text: 'I changed the furnace filter today.', want: ['upkeep_log'], alsoFine: ['note'] },
  { id: 'price-watch', text: 'Tell me when Nvidia drops below 100 dollars.', want: ['watch_add'] },
  { id: 'team-follow', text: 'I want to follow the Chicago Cubs this season.', want: ['team_follow'] },
  { id: 'tone', text: 'Can you be a bit less formal with me from now on?', want: ['tune_personality'] },
  { id: 'humanize', text: 'This sounds like a robot wrote it, make it sound like a person: "We are pleased to inform you that your request has been processed successfully."', want: ['humanize_text'], alsoFine: [] },
  { id: 'forget-fact', text: "Forget that I work at the bakery, that's not true anymore.", want: ['fact_forget'], alsoFine: ['facts_list'] },
  { id: 'promises', text: 'What have I promised people that I still owe them?', want: ['promise_list'], alsoFine: ['people_due', 'follow_ups'] },
  { id: 'gift', text: 'Any gift ideas for my dad? His birthday is coming up.', want: ['people_gift_ideas'], alsoFine: ['person_lookup'] },
  { id: 'meeting', text: 'What came out of my last meeting?', want: ['meeting_list', 'meeting_summarize'], alsoFine: ['recall'] },
  { id: 'spreadsheet', text: 'In the sales spreadsheet I uploaded, which month had the highest total?', want: ['analyze_table'], alsoFine: ['library'] },

  // Other languages (the short list knows six).
  { id: 'es-remind', text: 'Recuérdame comprar leche mañana por la mañana.', want: ['remind'], alsoFine: ['todo'] },
  { id: 'de-stock', text: 'Wie steht die Tesla-Aktie heute?', want: ['market_quote'], alsoFine: ['web_search'] },
  { id: 'fr-bill', text: 'Quelles factures dois-je payer bientôt ?', want: ['bill_list'] },
  { id: 'it-score', text: 'Com’è finita la partita della Juventus ieri sera?', want: ['sports_scores'], alsoFine: ['web_search', 'team_news'] },
  { id: 'pt-note', text: 'Anota aí: o código do portão é 4471.', want: ['note'] },

  // Held out: written after the word lists were tuned on the cases above, and not tuned on. Their
  // misses are left as they are found, so the score here is the honest one (ids start with h-).
  { id: 'h-score-beat', text: 'Did Arsenal beat Chelsea at the weekend?', want: ['sports_scores'], alsoFine: ['web_search', 'team_news'] },
  { id: 'h-stock-crypto', text: 'What is Bitcoin trading at right now?', want: ['market_quote'], alsoFine: ['web_search'] },
  { id: 'h-timer-track', text: 'I am starting on the Miller kitchen job, track my time.', want: ['time_start'] },
  { id: 'h-tone-blunt', text: 'Stop sugarcoating things, just be straight with me.', want: ['tune_personality'] },
  { id: 'h-humanize-stiff', text: 'This email reads really stiff, can you loosen it up? "Per my previous message, kindly revert at your earliest convenience."', want: ['humanize_text'] },
  { id: 'h-bill-new', text: 'My internet is 65 a month and comes out on the 3rd, add it to my bills.', want: ['bill_add'] },
  { id: 'h-renewal-license', text: 'My driving license runs out next August, do not let me miss it.', want: ['renewal_add'], alsoFine: ['remind'] },
  { id: 'h-upkeep-oil', text: 'Got the oil changed on the truck this morning, 82,000 miles.', want: ['upkeep_log'], alsoFine: ['note'] },
  { id: 'h-watch-flight', text: 'Let me know if the price of that standing desk goes under 300.', want: ['product_watch_add', 'watch_add'] },
  { id: 'h-decide-job', text: 'I have two job offers and cannot pick. One pays more, the other is closer to home.', want: ['decide'], alsoFine: ['ask_choice', 'compare'] },
  { id: 'h-shop-near', text: 'Is there a hardware store open near me?', want: ['stores_near'], alsoFine: ['find_product', 'web_search'] },
  { id: 'h-expenses', text: 'What did I spend on eating out in October?', want: ['budget_summary'], alsoFine: ['purchases_list', 'expense_report'] },
  { id: 'h-person-note', text: 'Note for later: my boss Karen hates being called before 10.', want: ['person_note'], alsoFine: ['note'] },
  { id: 'h-recall', text: 'Remind me what that restaurant was that you suggested last month?', want: ['recall'], alsoFine: ['ask_everything'] },
  { id: 'h-es-score', text: '¿Cómo quedó el Barça ayer?', want: ['sports_scores'], alsoFine: ['web_search', 'team_news'] },
  { id: 'h-de-bill', text: 'Welche Rechnungen sind diese Woche fällig?', want: ['bill_list'] },
  { id: 'h-fr-research', text: 'Peux-tu te renseigner sur les meilleures pompes à chaleur ?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'h-research-into', text: 'I need you to look into which air purifiers are actually worth buying.', want: ['research_start'], alsoFine: ['web_search', 'find_product', 'compare'], route: 'research' },
  { id: 'h-not-research', text: 'I did some research on my family tree over the weekend, it was fun.', want: [], route: 'chat' },
  // Fresh: written after picking by meaning (Z7) was built and its numbers set, run once, never
  // tuned on (ids start with f-). The h- cases above were looked at while setting those numbers.
  { id: 'f-hours-week', text: 'How many hours have I put in this week?', want: ['time_report'] },
  { id: 'f-new-client', text: 'I just landed a new customer, Brightside Dental. Put them in.', want: ['client_add'] },
  { id: 'f-paid-bill', text: 'I paid the water bill this morning.', want: ['bill_paid'], alsoFine: ['bill_list'] },
  { id: 'f-cap-spend', text: 'I want to cap what I spend on takeout at 150 a month.', want: ['budget_limit'] },
  { id: 'f-subscriptions', text: 'What am I paying for every month that I might have forgotten about?', want: ['budget_subscriptions'], alsoFine: ['bill_list', 'budget_summary'] },
  { id: 'f-unpaid-invoices', text: 'Who still owes me money for work I billed?', want: ['invoice_list'], alsoFine: ['clients_pipeline'] },
  { id: 'f-standings', text: 'Where are the Celtics in the table right now?', want: ['sports_standings'], alsoFine: ['web_search', 'team_news'] },
  { id: 'f-injury', text: 'Is anyone on the Yankees hurt at the moment?', want: ['team_news'], alsoFine: ['web_search'] },
  { id: 'f-what-you-know', text: 'What do you actually know about me and my family?', want: ['facts_list'], alsoFine: ['people_list', 'recall', 'my_details_get'] },
  { id: 'f-who-waiting', text: 'Is anyone waiting to hear back from me?', want: ['people_due'], alsoFine: ['follow_ups', 'promise_list'] },
  { id: 'f-card-text', text: 'Write something nice I can put in a birthday card for my aunt Rosa.', want: ['people_gift_card'], alsoFine: ['person_lookup'] },
  { id: 'f-past-decisions', text: 'What big choices have I made lately, and how did they turn out?', want: ['decision_list'], alsoFine: ['recall'] },
  { id: 'f-lease-check', text: 'Can you go through my lease and tell me if anything in it looks off?', want: ['contract_review'], alsoFine: ['library', 'doc_checklist'] },
  { id: 'f-meeting-todos', text: 'Here are my notes from the call. Pull out who has to do what: Sam sends the quote by Friday, I book the venue, Lee checks the budget.', want: ['action_items'], alsoFine: ['todo'] },
  { id: 'f-shared-list', text: 'What is on the family grocery list?', want: ['household_lists'], alsoFine: ['todo'] },
  { id: 'f-watches', text: 'What am I currently being alerted about?', want: ['watch_list'], alsoFine: ['product_watch_list', 'remind'] },
  { id: 'f-my-address', text: 'What shipping address do you have on file for me?', want: ['my_details_get'], alsoFine: ['facts_list'] },
  { id: 'f-odds', text: 'If the line is minus 150, what chance does that imply?', want: ['odds_math'] },
  { id: 'f-log-time', text: 'Put down three and a half hours for yesterday on the Garcia remodel.', want: ['time_add'] },
  { id: 'f-quote', text: 'Send Mrs. Patel an estimate for repainting two bedrooms, 1,400 dollars.', want: ['invoice_make'], alsoFine: ['invoice_send', 'client_add'] },
  // Other languages, said in a person's own words (ids start with x-): what picking by meaning does
  // outside English depends on the embedding model (docs/TOOL_EVALS.md, "Third run").
  { id: 'x-es-hours', text: '¿Cuántas horas llevo trabajadas esta semana?', want: ['time_report'] },
  { id: 'x-es-paid', text: 'Esta mañana pagué el recibo del agua.', want: ['bill_paid'], alsoFine: ['bill_list'] },
  { id: 'x-es-standings', text: '¿En qué puesto va el Real Madrid ahora mismo?', want: ['sports_standings'], alsoFine: ['web_search', 'team_news'] },
  { id: 'x-es-blunt', text: 'Deja de endulzarme las cosas, háblame claro.', want: ['tune_personality'] },
  { id: 'x-fr-client', text: 'Je viens de décrocher un nouveau client, le cabinet Dupont. Ajoute-le.', want: ['client_add'] },
  { id: 'x-fr-cap', text: 'Je veux limiter mes dépenses de restaurant à 150 euros par mois.', want: ['budget_limit'] },
  { id: 'x-fr-know', text: 'Qu’est-ce que tu sais vraiment sur moi et ma famille ?', want: ['facts_list'], alsoFine: ['people_list', 'recall', 'my_details_get'] },
  { id: 'x-fr-license', text: 'Mon permis de conduire expire en août prochain, ne me laisse pas l’oublier.', want: ['renewal_add'], alsoFine: ['remind'] },
  { id: 'x-de-timer', text: 'Ich fange jetzt mit der Küche bei Müllers an, stopp bitte die Zeit mit.', want: ['time_start'] },
  { id: 'x-de-owed', text: 'Wer schuldet mir noch Geld für Arbeit, die ich abgerechnet habe?', want: ['invoice_list'], alsoFine: ['clients_pipeline'] },
  { id: 'x-de-oil', text: 'Heute Morgen Ölwechsel beim Transporter gemacht, 132.000 Kilometer.', want: ['upkeep_log'], alsoFine: ['note'] },
  { id: 'x-de-decide', text: 'Ich habe zwei Jobangebote und kann mich nicht entscheiden. Eins zahlt mehr, das andere ist näher an zu Hause.', want: ['decide'], alsoFine: ['ask_choice', 'compare'] },
  { id: 'x-pt-subs', text: 'O que eu pago todo mês e talvez já tenha esquecido?', want: ['budget_subscriptions'], alsoFine: ['bill_list', 'budget_summary'] },
  { id: 'x-pt-desk', text: 'Me avisa se o preço daquela mesa ficar abaixo de 300.', want: ['product_watch_add', 'watch_add'] },
  { id: 'x-pt-spent', text: 'Quanto eu gastei comendo fora em outubro?', want: ['budget_summary'], alsoFine: ['purchases_list', 'expense_report'] },
  { id: 'x-pt-boss', text: 'Guarda isso: minha chefe Carla detesta que liguem para ela antes das 10.', want: ['person_note'], alsoFine: ['note'] },
  { id: 'x-it-injury', text: 'C’è qualche infortunato nell’Inter in questo momento?', want: ['team_news'], alsoFine: ['web_search'] },
  { id: 'x-it-store', text: 'C’è una ferramenta aperta qui vicino?', want: ['stores_near'], alsoFine: ['find_product', 'web_search'] },
  { id: 'x-it-bill', text: 'La mia connessione costa 30 euro al mese e viene addebitata il 5, aggiungila alle bollette.', want: ['bill_add'] },
  { id: 'x-it-stiff', text: 'Questa mail suona troppo rigida, la puoi ammorbidire? "Come da mia precedente, resto in attesa di un Suo cortese riscontro."', want: ['humanize_text'] },
  // Other languages, a second set (ids start with y-): written after bge-m3's floors were set on
  // the x- cases, and run once as found (docs/TOOL_EVALS.md, "Fourth run").
  { id: 'y-es-invoice', text: 'Prepárale una factura a Construcciones Vega por 8 horas de asesoría a 60 euros la hora.', want: ['invoice_make'], alsoFine: ['client_add'] },
  { id: 'y-es-recall', text: '¿Cómo se llamaba aquel restaurante que me recomendaste el mes pasado?', want: ['recall'], alsoFine: ['ask_everything'] },
  { id: 'y-es-promise', text: '¿Qué les he prometido a otras personas que todavía tengo pendiente?', want: ['promise_list'], alsoFine: ['follow_ups', 'people_due'] },
  { id: 'y-es-odds', text: 'Si la cuota es menos 150, ¿qué probabilidad implica eso?', want: ['odds_math'] },
  { id: 'y-fr-timer', text: 'Je commence le chantier chez les Martin, compte mon temps.', want: ['time_start'] },
  { id: 'y-fr-gift', text: 'Tu as des idées de cadeau pour mon père ? Son anniversaire approche.', want: ['people_gift_ideas'], alsoFine: ['person_lookup', 'find_product', 'people_gift_card'] },
  { id: 'y-fr-spent', text: 'Combien j’ai dépensé au restaurant en octobre ?', want: ['budget_summary'], alsoFine: ['purchases_list', 'expense_report'] },
  { id: 'y-fr-list', text: 'Qu’est-ce qu’il y a sur la liste de courses de la famille ?', want: ['household_lists'], alsoFine: ['todo'] },
  { id: 'y-de-paid', text: 'Die Wasserrechnung habe ich heute Morgen bezahlt.', want: ['bill_paid'], alsoFine: ['bill_list'] },
  { id: 'y-de-address', text: 'Welche Lieferadresse hast du von mir gespeichert?', want: ['my_details_get'], alsoFine: ['facts_list'] },
  { id: 'y-de-standings', text: 'Auf welchem Tabellenplatz steht Bayern München gerade?', want: ['sports_standings'], alsoFine: ['web_search', 'team_news'] },
  { id: 'y-de-lease', text: 'Kannst du meinen Mietvertrag durchgehen und mir sagen, ob dir etwas komisch vorkommt?', want: ['contract_review'], alsoFine: ['library', 'doc_checklist'] },
  { id: 'y-pt-client', text: 'Acabei de fechar com um cliente novo, a Clínica Sorriso. Cadastra aí.', want: ['client_add'] },
  { id: 'y-pt-hours', text: 'Quantas horas eu já trabalhei esta semana?', want: ['time_report'] },
  { id: 'y-pt-waiting', text: 'Tem alguém esperando uma resposta minha?', want: ['people_due'], alsoFine: ['follow_ups', 'promise_list'] },
  { id: 'y-pt-formal', text: 'Dá para você ser um pouco menos formal comigo daqui para frente?', want: ['tune_personality'] },
  { id: 'y-it-cap', text: 'Voglio mettere un tetto di 150 euro al mese a quello che spendo in cibo da asporto.', want: ['budget_limit'] },
  { id: 'y-it-decisions', text: 'Quali scelte importanti ho fatto ultimamente, e come sono andate?', want: ['decision_list'], alsoFine: ['recall'] },
  { id: 'y-it-license', text: 'La mia patente scade ad agosto prossimo, non farmelo dimenticare.', want: ['renewal_add'], alsoFine: ['remind'] },
  { id: 'y-it-alerts', text: 'Di cosa mi stai avvisando in questo momento?', want: ['watch_list'], alsoFine: ['product_watch_list', 'remind'] },
  // Routing, fresh (ids start with r-): written after the numbers for routing by meaning were set
  // (ROUTE_MEANT in src/tool-meaning.ts), run as found. Research asks without the usual words, and
  // messages that only sound like them.
  { id: 'r-vacuum', text: 'I keep hearing mixed things about robot vacuums. Can you get to the bottom of whether they are worth it?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-solar', text: 'What is the general consensus on home solar panels these days? Check a few places.', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-school', text: 'We are moving to Austin. Could you gather what is out there about the public schools and sum it up?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-mattress', text: 'I want a proper rundown of the best mattresses for back pain, with where you got it from.', want: ['research_start'], alsoFine: ['web_search', 'find_product', 'compare'], route: 'research' },
  { id: 'r-creatine', text: 'Is creatine actually safe long term? Go through the studies and tell me what they found.', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-es-coche', text: '¿Me puedes informar bien sobre qué coche eléctrico conviene más ahora mismo, con fuentes?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-de-versicherung', text: 'Kannst du dich mal schlau machen, welche Haftpflichtversicherung gerade am besten abschneidet?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-it-caldaia', text: 'Mi fai un quadro completo delle migliori caldaie a condensazione, guardando più fonti?', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'r-not-told', text: 'My doctor told me to look into yoga, so I signed up for a class on Thursday.', want: [], route: 'chat' },
  { id: 'r-not-compare', text: 'Which do you like better, autumn or spring?', want: [], route: 'chat' },
  { id: 'r-not-sum', text: 'Sum up what we talked about yesterday, please.', want: ['recall'], alsoFine: ['ask_everything'], route: 'chat' },
  { id: 'r-not-find', text: 'Find the note where I wrote down the wifi password.', want: ['note', 'recall'], alsoFine: ['ask_everything', 'read_note', 'list_notes'], route: 'chat' },
  { id: 'r-not-report', text: 'I have to hand in a big report on Friday and I am dreading it.', want: [], route: 'chat' },
  { id: 'r-not-reviews', text: 'The reviews for my bakery have been great this month, I am so happy.', want: [], route: 'chat' },
  { id: 'r-not-quick', text: 'What year did the Berlin Wall come down?', want: [], alsoFine: ['web_search'], route: 'chat' },
  { id: 'r-not-es', text: 'Estuve leyendo sobre coches eléctricos todo el fin de semana, me encantan.', want: [], route: 'chat' },
  // Just talking: no tool.
  { id: 'chat-hello', text: 'Morning! Slept terribly, the neighbors had a party.', want: [], route: 'chat' },
  { id: 'chat-opinion', text: 'Do you think it is rude to leave a party without saying goodbye?', want: [], route: 'chat' },
  { id: 'chat-math', text: 'What is 15 percent of 80?', want: [], route: 'chat' },
  { id: 'chat-explain', text: 'Explain in two sentences why the sky is blue.', want: [], alsoFine: [], route: 'chat' },
  // T171: more plain talk, for how many tools meaning adds when nobody asks for anything. t- may be
  // tuned on; th- were written with them and never tuned on.
  { id: 't-tired', text: 'Ugh, what a week. I just want to lie on the couch and do nothing.', want: [], route: 'chat' },
  { id: 't-cat', text: 'My cat just knocked my coffee off the desk and looked me right in the eye.', want: [], route: 'chat' },
  { id: 't-thanks', text: 'Thank you, that really helped me calm down.', want: [], route: 'chat' },
  { id: 't-grandma', text: 'I miss my grandma. She made the best apple pie every Sunday.', want: [], route: 'chat' },
  { id: 't-favorite', text: 'What is your favorite season and why?', want: [], route: 'chat' },
  { id: 't-dinner', text: 'We had tacos for dinner and the kids were actually nice to each other for once.', want: [], route: 'chat' },
  { id: 't-nervous', text: 'I have a job interview tomorrow and I am so nervous.', want: [], route: 'chat' },
  { id: 't-joke', text: 'Haha, you are funny today.', want: [], route: 'chat' },
  { id: 't-es-dia', text: 'Hoy fue un día largo, pero estoy contento de estar en casa.', want: [], route: 'chat' },
  { id: 't-fr-pluie', text: 'Il pleut encore, j’en ai marre de cet hiver.', want: [], route: 'chat' },
  { id: 't-de-garten', text: 'Ich war heute den ganzen Tag im Garten, das hat richtig gutgetan.', want: [], route: 'chat' },
  { id: 't-ok', text: 'Okay, sounds good to me.', want: [], route: 'chat' },
  { id: 'th-dog', text: 'The dog next door barked all night and I could not sleep at all.', want: [], route: 'chat' },
  { id: 'th-proud', text: 'I finally finished painting the bedroom, I am really proud of how it turned out.', want: [], route: 'chat' },
  { id: 'th-dream', text: 'I had the weirdest dream about flying over the ocean last night.', want: [], route: 'chat' },
  { id: 'th-friend', text: 'My best friend is moving to another city and I feel a bit lost.', want: [], route: 'chat' },
  { id: 'th-think', text: 'Do you think people can really change?', want: [], route: 'chat' },
  { id: 'th-music', text: 'This song has been stuck in my head all day, it is driving me crazy.', want: [], route: 'chat' },
  { id: 'th-lunch', text: 'Just had the best sandwich of my life.', want: [], route: 'chat' },
  { id: 'th-bye', text: 'Alright, I am off to bed. Good night!', want: [], route: 'chat' },
  { id: 'th-pt-saudade', text: 'Estou com saudade das férias, foi tão bom ficar na praia.', want: [], route: 'chat' },
  { id: 'th-it-stanco', text: 'Sono stanchissimo, oggi al lavoro è stato un disastro.', want: [], route: 'chat' },
  { id: 'th-es-risa', text: 'Jajaja, mi hermano se cayó en la piscina con la ropa puesta.', want: [], route: 'chat' },
  { id: 'th-de-wetter', text: 'Endlich scheint mal wieder die Sonne, ich freue mich so.', want: [], route: 'chat' },

  // Which model: research asks go to the research model, a coding chat to the coding model.
  { id: 'route-research', text: 'Research the best budget e-readers and what people are saying about them.', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'route-lookup', text: 'Look up how much a heat pump costs to run in a cold climate.', want: ['web_search'], alsoFine: ['research_start', 'web_fetch'], route: 'research' },
  { id: 'route-es-research', text: 'Investiga cuáles son los mejores lectores electrónicos baratos.', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'route-de-research', text: 'Recherchiere bitte, was eine Wärmepumpe im Betrieb kostet.', want: ['research_start'], alsoFine: ['web_search'], route: 'research' },
  { id: 'route-not-research', text: 'My brother does cancer research in Boston, I am so proud of him.', want: [], route: 'chat' },
  { id: 'code-read', text: 'What does the main function in this project do?', want: ['read_file', 'code_find', 'code_map'], alsoFine: ['list_dir', 'search', 'code_refs'], route: 'coding', coding: true },
  { id: 'code-tests', text: 'Run the tests and tell me what fails.', want: ['shell', 'start_job'], alsoFine: ['list_dir', 'read_file'], route: 'coding', coding: true },
  { id: 'code-find', text: 'Where is the function that parses dates defined?', want: ['code_find', 'search'], alsoFine: ['code_refs', 'code_map'], route: 'coding', coding: true },
  { id: 'code-status', text: 'What have I changed since the last commit?', want: ['git'], alsoFine: ['shell'], route: 'coding', coding: true },
];

/** A model's first move: the tools it called and the words it wrote. */
export interface Move {
  calls: string[];
  text: string;
}

export type Verdict = 'right' | 'looked' | 'wrong' | 'none' | 'error';

/**
 * How a model's first move counts.
 * - right:  it called a wanted tool (or, for a case that wants none, called nothing).
 * - looked: it asked for more tools (find_tools) instead: slower, not wrong.
 * - none:   a tool was wanted and it only wrote words.
 * - wrong:  it called something else (or called a tool when none was wanted).
 */
export function grade(c: Pick<EvalCase, 'want' | 'alsoFine'>, move: Move): Verdict {
  const fine = new Set([...c.want, ...(c.alsoFine ?? [])]);
  if (!c.want.length) return move.calls.length && !move.calls.every((n) => fine.has(n)) ? 'wrong' : 'right';
  if (move.calls.some((n) => fine.has(n))) return 'right';
  if (!move.calls.length) return 'none';
  return move.calls.every((n) => n === 'find_tools') ? 'looked' : 'wrong';
}

/**
 * T157 (roadmap B2): tools that only show once an account is connected. scripts/eval-tools.ts
 * --accounts runs these on a throwaway install with fake, local sign-ins (scripts/eval-tools-accounts.ts):
 * Gmail and Google Calendar, a second mailbox (IMAP), GitHub, Home Assistant and a paired computer.
 * Ids start with a-. Not in CASES: the in-app check-up runs on the owner's real install.
 */
const MAIL_FIND = ['mail_search', 'gmail_search'];
const MAIL_LOOK = ['mail_accounts', 'mail_needs_answer', 'gmail_needs_answer', 'ask_everything'];
export const ACCOUNT_CASES: EvalCase[] = [
  // Mail (two mailboxes: Gmail and a work IMAP box; either search tool is a fine first move).
  { id: 'a-mail-from', text: 'Did Jordan email me back about the lease?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'a-mail-receipt', text: 'Find the receipt Amazon sent me for the vacuum cleaner.', want: MAIL_FIND, alsoFine: ['ask_everything', 'purchases_list'] },
  { id: 'a-mail-owe', text: 'Who is still waiting on an answer from me?', want: ['mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['people_due', 'follow_ups', 'promise_list'] },
  { id: 'a-mail-unread', text: 'Anything important in my inbox this morning?', want: [...MAIL_FIND, 'mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['mail_accounts'] },
  { id: 'a-mail-reply', text: 'Write a reply to the landlord saying Tuesday at 10 works for the inspection, but let me look at it before it goes.', want: ['mail_draft', 'gmail_draft'], alsoFine: MAIL_FIND },
  { id: 'a-mail-send', text: 'Email sam@example.com that I will be 15 minutes late to the meeting.', want: ['mail_send', 'gmail_send', 'mail_draft', 'gmail_draft'] },
  { id: 'a-mail-archive', text: 'Archive all the newsletters in my inbox from last month.', want: ['mail_organize', 'gmail_organize'], alsoFine: [...MAIL_FIND, 'mail_senders', 'gmail_senders'] },
  { id: 'a-mail-who', text: 'My inbox is a mess. Who sends me the most junk?', want: ['mail_senders', 'gmail_senders'], alsoFine: MAIL_FIND },
  { id: 'a-mail-unsub', text: 'How do I get off the Groupon mailing list?', want: ['mail_unsubscribe_info', 'gmail_unsubscribe_info'], alsoFine: MAIL_FIND },
  { id: 'a-mail-thread', text: 'Sum up the whole back and forth with the contractor about the roof.', want: [...MAIL_FIND, 'mail_thread', 'gmail_thread'], alsoFine: ['recall', 'ask_everything'] },
  { id: 'a-mail-add', text: 'I want you to also watch my Yahoo email.', want: ['mail_add_account'], alsoFine: ['mail_accounts', 'settings_guide'] },
  { id: 'a-mail-which', text: 'Which of my email accounts can you get into?', want: ['mail_accounts'] },
  // Calendar.
  { id: 'a-cal-tomorrow', text: "What's on my calendar tomorrow?", want: ['calendar_events'], alsoFine: ['agenda_list'] },
  { id: 'a-cal-free', text: 'Am I free on Friday afternoon?', want: ['calendar_events'] },
  { id: 'a-cal-add', text: 'Put dinner with Maya on my calendar for Saturday at 7pm.', want: ['calendar_add'], alsoFine: ['calendar_events'] },
  { id: 'a-cal-move', text: 'Push my dentist appointment back an hour.', want: ['calendar_update', 'calendar_events'] },
  { id: 'a-cal-cancel', text: 'Take the team lunch on Thursday off my calendar, it got cancelled.', want: ['calendar_remove', 'calendar_events'] },
  { id: 'a-cal-week', text: 'How busy does next week look for me?', want: ['calendar_events'], alsoFine: ['agenda_list'] },
  // GitHub.
  { id: 'a-gh-issues', text: 'What issues are open on alex/garden-app?', want: ['github_list'] },
  { id: 'a-gh-pr', text: 'Read pull request 42 on alex/garden-app and tell me what it changes.', want: ['github_read', 'review_pr'] },
  { id: 'a-gh-new', text: 'File a bug on alex/garden-app: the watering reminder fires twice on Sundays.', want: ['github_create_issue'] },
  { id: 'a-gh-comment', text: 'Leave a comment on issue 17 in alex/garden-app saying I can reproduce it on Android.', want: ['github_comment'], alsoFine: ['github_read'] },
  { id: 'a-gh-review', text: 'Can you review https://github.com/alex/garden-app/pull/42 for me?', want: ['review_pr'], alsoFine: ['github_read'] },
  { id: 'a-gh-work', text: 'Have a go at issue 17 on alex/garden-app and open a pull request when it works.', want: ['work_on_issue'], alsoFine: ['github_read'] },
  // Home Assistant.
  { id: 'a-home-lights', text: 'Turn off the living room lights.', want: ['home_control', 'home_status'] },
  { id: 'a-home-thermo', text: 'Set the heating to 20 degrees.', want: ['home_control', 'home_status'] },
  { id: 'a-home-lock', text: 'Did I lock the front door?', want: ['home_status'] },
  { id: 'a-home-temp', text: "How warm is it in the baby's room right now?", want: ['home_status'] },
  // The paired computer.
  { id: 'a-pc-tabs', text: 'What tabs do I have open on my laptop?', want: ['pc_my_tabs'], alsoFine: ['pc_devices', 'pc_browser_tabs'] },
  { id: 'a-pc-file', text: 'Open the budget spreadsheet in my Documents folder on my computer and tell me the total.', want: ['pc_files'], alsoFine: ['pc_devices', 'pc_open'] },
  { id: 'a-pc-browse', text: 'On my computer, open the airline website and check me in for flight UA 512.', want: ['pc_browser_open'], alsoFine: ['pc_devices', 'pc_open'] },
  { id: 'a-pc-screen', text: 'Look at my screen, why is this window showing an error?', want: ['pc_look'], alsoFine: ['pc_windows', 'pc_devices'] },
  { id: 'a-pc-disk', text: 'How much free disk space is left on my PC?', want: ['pc_run'], alsoFine: ['pc_devices', 'pc_checkup'] },
  { id: 'a-pc-app', text: 'Open Spotify on my desktop.', want: ['pc_open_app', 'pc_open'], alsoFine: ['pc_devices'] },
  // Other languages.
  { id: 'a-de-mail', text: 'Hat mir die Hausverwaltung schon wegen der Nebenkosten geschrieben?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'a-es-cal', text: '¿Qué tengo en el calendario el lunes?', want: ['calendar_events'], alsoFine: ['agenda_list'] },
  { id: 'a-fr-home', text: 'Éteins la lumière de la cuisine, s’il te plaît.', want: ['home_control', 'home_status'] },
  { id: 'a-it-mail', text: 'Scrivi una mail a Giulia per dirle che la cena è spostata a venerdì.', want: ['mail_send', 'gmail_send', 'mail_draft', 'gmail_draft'], alsoFine: ['person_lookup'] },
  // Talking about these things, not asking for them: no tool.
  { id: 'a-not-mail', text: 'I hate how much email I get at work, it never stops.', want: [], route: 'chat' },
  { id: 'a-not-lights', text: 'We finally put up the new lights in the garden, they look lovely.', want: [], route: 'chat' },
  // Held out (ids ah-): written before anything was changed for the cases above, never tuned on.
  { id: 'ah-mail-bank', text: 'Has my bank sent anything about the new card?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ah-mail-forward', text: 'Send Priya the flight details from the email Delta sent me.', want: [...MAIL_FIND, 'mail_send', 'gmail_send', 'mail_draft', 'gmail_draft'] },
  { id: 'ah-mail-answer', text: "Answer Tom's message, tell him the party is still on.", want: ['mail_draft', 'gmail_draft', 'mail_send', 'gmail_send', ...MAIL_FIND] },
  { id: 'ah-mail-trash', text: 'Clear out all the LinkedIn notifications cluttering my mail.', want: ['mail_organize', 'gmail_organize'], alsoFine: [...MAIL_FIND, 'mail_senders', 'gmail_senders'] },
  { id: 'ah-mail-ignored', text: 'Have I left anybody hanging this week?', want: ['mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['people_due', 'follow_ups', 'promise_list'] },
  { id: 'ah-cal-when', text: 'When is my next haircut?', want: ['calendar_events'], alsoFine: ['remind', 'agenda_list'] },
  { id: 'ah-cal-block', text: 'Block out Wednesday morning for deep work.', want: ['calendar_add'], alsoFine: ['calendar_events'] },
  { id: 'ah-cal-clash', text: 'Does anything clash with the school play on the 12th at 6?', want: ['calendar_events'] },
  { id: 'ah-cal-rename', text: 'Change the title of tomorrow’s 3pm meeting to "Budget review".', want: ['calendar_update', 'calendar_events'] },
  { id: 'ah-gh-prs', text: 'Any pull requests waiting for me on alex/garden-app?', want: ['github_list'] },
  { id: 'ah-gh-ci', text: 'Open a ticket on alex/garden-app: the login page is blank on Safari.', want: ['github_create_issue'] },
  { id: 'ah-home-garage', text: 'Is the garage open?', want: ['home_status'] },
  { id: 'ah-home-night', text: 'Run the good night scene.', want: ['home_control', 'home_status'] },
  { id: 'ah-pc-downloads', text: "What's in my Downloads folder on my laptop?", want: ['pc_files'], alsoFine: ['pc_devices', 'pc_browser_downloads'] },
  { id: 'ah-pc-type', text: 'Fill in my address on the checkout page I have open in Chrome.', want: ['pc_fill_form'], alsoFine: ['pc_my_tabs', 'pc_devices', 'pc_look', 'my_details'] },
  { id: 'ah-pc-cmd', text: 'Check which version of Python is installed on my computer.', want: ['pc_run'], alsoFine: ['pc_devices'] },
  { id: 'ah-de-cal', text: 'Trag mir für Donnerstag um 14 Uhr einen Zahnarzttermin ein.', want: ['calendar_add'], alsoFine: ['calendar_events', 'remind'] },
  { id: 'ah-pt-mail', text: 'Chegou algum e-mail da escola do meu filho hoje?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ah-es-home', text: 'Sube la calefacción a 22 grados.', want: ['home_control', 'home_status'] },
  { id: 'ah-not-cal', text: 'My calendar has been so packed lately, I need a holiday.', want: [], route: 'chat' },
  // T165 (ids ad-): new dev cases of the kinds the held-out set still missed (someone sent something,
  // answer someone's message, someone waiting on an answer, when the next thing is) and the two
  // mailboxes (one copy of a mail tool). Written for tuning; the ah- cases above stay held out.
  { id: 'ad-mail-school', text: 'Did the school send anything about the field trip?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ad-mail-insurer', text: 'Has the insurance company written back about my claim yet?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ad-mail-word', text: 'Any word from the plumber about Thursday?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ad-mail-heard', text: "I still haven't heard back from the recruiter, can you check?", want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ad-mail-note', text: "Reply to Maria's note and say Thursday works for me.", want: ['mail_draft', 'gmail_draft', 'mail_send', 'gmail_send', ...MAIL_FIND] },
  { id: 'ad-mail-getback', text: 'Get back to Ben about the invoice, tell him it was paid on Monday.', want: ['mail_draft', 'gmail_draft', 'mail_send', 'gmail_send', ...MAIL_FIND] },
  { id: 'ad-mail-respond', text: "Respond to my landlord's message, I'll be home on Saturday.", want: ['mail_draft', 'gmail_draft', 'mail_send', 'gmail_send', ...MAIL_FIND] },
  { id: 'ad-mail-waiting', text: 'Is anyone still waiting to hear back from me?', want: ['mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['people_due', 'follow_ups', 'promise_list'] },
  { id: 'ad-mail-forgot', text: "Who haven't I answered yet?", want: ['mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['people_due', 'follow_ups', 'promise_list', ...MAIL_FIND] },
  { id: 'ad-mail-keeping', text: 'Am I keeping somebody waiting for a reply?', want: ['mail_needs_answer', 'gmail_needs_answer'], alsoFine: ['people_due', 'follow_ups', 'promise_list'] },
  { id: 'ad-mail-yahoo', text: 'Look in my Yahoo mail for the concert tickets.', want: ['mail_search'], alsoFine: ['mail_accounts'] },
  { id: 'ad-mail-gmail', text: 'Check my Gmail for the boarding pass.', want: ['gmail_search'], alsoFine: ['mail_search'] },
  { id: 'ad-cal-dentist', text: "When's my next dentist visit?", want: ['calendar_events'], alsoFine: ['remind', 'agenda_list'] },
  { id: 'ad-cal-until', text: 'How long until my piano lesson?', want: ['calendar_events'], alsoFine: ['remind', 'agenda_list'] },
  { id: 'ad-cal-physio', text: 'When do I see the physio again?', want: ['calendar_events'], alsoFine: ['remind', 'agenda_list'] },
  { id: 'ad-de-mail', text: 'Hat sich der Vermieter schon wegen der Kaution gemeldet?', want: MAIL_FIND, alsoFine: MAIL_LOOK },
  { id: 'ad-es-cal', text: '¿Cuándo es mi próxima cita con el médico?', want: ['calendar_events'], alsoFine: ['agenda_list'] },
  { id: 'ad-not-answers', text: 'Nobody ever answers my questions at work, it drives me mad.', want: [], route: 'chat' },
];
