// S6 (docs/TRAVEL.md): her travel tools. Both only read: trip_list (the person's trips from booking
// email, each with its timeline) and trip_status (one trip: every booking with its local time and
// zone, confirmation codes, flight status from the source the person turned on, rebooking options).
// Adding to the calendar and making the packing list are the person's taps on the Trips page; she
// never books, changes or pays for travel.
import type { AppContext } from '../chat.ts';
import { travelFor } from '../travel.ts';
import { PlanError, tripPlansFor } from '../travel-plan.ts';
import { WorkError } from '../work/common.ts';
import { ToolError, type Tool } from './types.ts';

export function createTravelTools(getApp: () => AppContext): Tool[] {
  const t = () => travelFor(getApp());
  return [
    {
      defaultPermission: 'auto',
      interruptible: true,
      spec: { name: 'trip_list', description: 'The person’s trips, built from booking emails in all their mailboxes (flights, hotels, rental cars, trains, event tickets): each trip’s number, dates and bookings. Use trip_status for one trip’s times, confirmation codes and flight status.', parameters: { type: 'object', properties: { all: { type: 'boolean', description: 'Include past trips.' } } } },
      summarize: () => 'List trips',
      async run(args) {
        return t().listText(args.all === true);
      },
    },
    {
      defaultPermission: 'auto',
      interruptible: true,
      spec: { name: 'trip_status', description: 'One trip in order: each flight, hotel, car, train and event with its local time and time zone, confirmation codes, the latest flight status (delay, gate, cancelled) when a status source is on, and rebooking options after a cancellation. She never books or pays: for a change the person picks an option with the airline.', parameters: { type: 'object', properties: { id: { type: 'string', description: 'The trip number (trip_list). Without it: the next trip.' } } } },
      summarize: (a) => (a.id ? `Trip #${String(a.id)}` : 'Next trip'),
      async run(args) {
        const s = t();
        const raw = String(args.id ?? '').replace(/^#/, '').trim();
        const id = raw ? Number(raw) : s.trips()[0]?.id;
        if (!id || !Number.isInteger(id)) throw new ToolError(raw ? 'Which trip? Give its number (trip_list shows them).' : 'No upcoming trips found in email.');
        if (!s.trip(id)) throw new ToolError('No trip with that number.');
        return s.statusText(await s.checkNow(id));
      },
    },
    // T212 W11: planning ahead. Booking and buying stay his step: she gives the link, never books.
    {
      defaultPermission: 'auto',
      changes: true,
      spec: {
        name: 'trip_plan',
        description: "Plan a trip ahead, before booking: make (title, place, start, end YYYY-MM-DD, people, budget, currency); list; show (id): the itinerary, the options and item ids; option (id, part go|stay, name, price, url, values {column: value}, notes): an option to compare (scores worked out in code); pick (id, part, row): put an option on the itinerary as 'to book'; add (id, day, time HH:MM, title, kind travel|stay|see|food|errand|other, place, cost, link, note): an itinerary item; edit (item, ...); remove_item (item); booked (item, on): when HE says he booked it; markdown (id): the itinerary as text; remove (id). Check real facts (prices, times, opening hours) with web search; never invent them. Never book, reserve, sign in or pay: give him the link.",
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['make', 'list', 'show', 'option', 'pick', 'add', 'edit', 'remove_item', 'booked', 'markdown', 'remove'] },
            id: { type: 'number', description: 'The plan.' },
            item: { type: 'number', description: 'An itinerary item.' },
            row: { type: 'number', description: 'An option row (from show).' },
            part: { type: 'string', enum: ['go', 'stay'] },
            title: { type: 'string' },
            place: { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
            people: { type: 'number' },
            budget: { type: 'number' },
            currency: { type: 'string' },
            name: { type: 'string' },
            price: { type: 'number' },
            url: { type: 'string' },
            values: { type: 'object' },
            notes: { type: 'string' },
            day: { type: 'string' },
            time: { type: 'string' },
            kind: { type: 'string' },
            cost: { type: 'number' },
            link: { type: 'string' },
            note: { type: 'string' },
            on: { type: 'boolean' },
          },
          required: ['action'],
        },
      },
      summarize: (a) => `Trip plan: ${String(a.action ?? 'list')}${a.title ? ` ${String(a.title).slice(0, 60)}` : ''}`,
      async run(a) {
        const tp = tripPlansFor(getApp());
        const id = Number(a.id);
        const item = Number(a.item);
        try {
          switch (a.action) {
            case 'make':
              return `${tp.text(tp.make(a).id)}\nIt is on the Trips page under Planning.`;
            case 'show':
              return tp.text(id);
            case 'option':
              tp.addOption(id, a.part === 'stay' ? 'stay' : 'go', a);
              return tp.text(id);
            case 'pick':
              tp.pick(id, a.part === 'stay' ? 'stay' : 'go', Number(a.row));
              return `On the itinerary as "to book". He books it himself on the site; give him the link.\n${tp.text(id)}`;
            case 'add':
              return tp.text(tp.addItem(id, { ...a, toBook: false }).id);
            case 'edit':
              return tp.text(tp.editItem(item, a).id);
            case 'remove_item':
              return tp.text(tp.removeItem(item).id);
            case 'booked':
              return tp.text(tp.booked(item, a.on !== false).id);
            case 'markdown':
              return tp.markdown(id);
            case 'remove':
              tp.remove(id);
              return `Removed trip plan #${id}.`;
            default: {
              const all = tp.list();
              return all.length ? all.map((p) => `- #${p.id} ${p.title} (${p.start} to ${p.end}): ${p.items} items, ${p.toBook} to book, about ${p.total}${p.currency ? ` ${p.currency}` : ''}`).join('\n') : 'No trip plans yet.';
            }
          }
        } catch (err) {
          if (err instanceof PlanError || err instanceof WorkError) throw new ToolError(err.message);
          throw err;
        }
      },
    },
  ];
}
