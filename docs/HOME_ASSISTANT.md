# Noetrel and Home Assistant

Noetrel and Home Assistant work both ways. Each direction is set up on its own; you can use either
or both.

## 1. Sara controls your home

Sara reads the state of your home and, with your OK, changes things (lights, switches, locks,
covers, climate, scenes, scripts).

1. In Home Assistant: your profile → **Security → Long-lived access tokens → Create token**.
2. In Noetrel: **Settings → Connections → Apps and services → Home Assistant**. Enter your Home Assistant address (for
   example `http://homeassistant.local:8123` or your Nabu Casa address) and the token.

The token is kept in Noetrel's encrypted vault. Reading states runs on its own; anything that changes
something asks you first, every time. Names in Home Assistant are treated as information only,
never as instructions to her. See [PRIVACY.md](PRIVACY.md) for what this sends.

### Find it, test it, start scenes by voice (V2.3)

- **Find it for me** (next to the address): Noetrel asks your home network once where Home Assistant is
  (mDNS, `_home-assistant._tcp`) and fills in the address. Only that question is sent: no token. Several
  answers give a picker. Nothing answers? Type the address (another network, a VPN, or mDNS blocked by
  the router or Docker's network mode). Private local mode skips it.
- **Test token**: checks the typed address and token without saving them: your home's name, its
  version and how many scenes and scripts it has, or a plain reason (refused token, unreachable, not
  Home Assistant). An empty token field tests the saved token.
- **Say it to start**: your scenes and scripts as voice routines. Switch one on, keep its name or type
  other words, press *Save voice routines*. In Talk with Sara, car mode or a phone call, say the words
  ("Hey Sara, movie night", "start movie night", "movie night please"): it runs at once and she says
  "Movie night is on." No model is asked. Typed messages never start them, and a sentence that only
  mentions the words ("what should we watch on movie night?") goes to her as usual.
- **Locks and alarms keep asking**: a scene or script named like a lock, door, garage, gate or alarm
  can't be picked. When she wants to lock, unlock or change an alarm, the card waits for a tap; a spoken
  "yes" doesn't answer it.

## 2. Home Assistant talks to Sara

The **Sara integration for Home Assistant** (in [`integrations/home-assistant/`](../integrations/home-assistant/README.md),
installable with HACS) makes Sara:

- a **conversation agent** for Assist and voice satellites (Settings → Voice assistants);
- an action, **`sara.send_message`**, that asks her something from an automation and returns her
  reply;
- **`notify.sara_note`**, for notes she answers in her own time;
- a **last reply** sensor (its state is when she last answered; her words are in its `text`
  attribute, which Home Assistant doesn't keep in its history).

It signs in like the terminal client and the VS Code extension ([clients.md](clients.md)): Home
Assistant shows a code, you approve it in Noetrel under **Settings → Connections → Devices and
sign-in** (or on the `/device` page), confirming with your owner token, two-step code or passkey.
Home Assistant then has its own device token, listed as "Home Assistant"; sign it out there to end
it. That token only reaches Home Assistant's own conversations (titled "Home Assistant" in Noetrel):
not your other chats, settings or memory pages. Like other apps, Home Assistant conversations
don't bring up things from your private chats, and her tools stay off there unless you allow
other apps to use them (Settings → Connections → Apps and services → Other apps). `sara.send_message` only works in
conversations the integration started.

The safety layer runs on the Noetrel server and is the same as in the Noetrel apps: the AI disclosure
is shown (and must be accepted once during setup), crisis resources still appear, and replies the
safety checks replace arrive replaced. When she asks for an approval during a Home Assistant
conversation, Home Assistant can't answer for you: it declines and her reply says what she wanted
to do, so you can ask again in the Noetrel app.

Install and options: [integrations/home-assistant/README.md](../integrations/home-assistant/README.md).

**Voice rooms (2.1):** a Home Assistant voice satellite or speaker is a shared room, like a group
channel: Sara keeps Home Assistant conversations non-explicit whatever Adult mode says, keeps your
private matters out unless you bring them up there, and answers in a few spoken sentences. From
integration 0.3.0 the words Home Assistant speaks have markdown, link addresses and emoji left out
(the conversation in Noetrel keeps her full reply).

## 3. Assist voice satellites and Google Home / Nest speakers

**Listening** goes through Home Assistant's Assist: Home Assistant → **Settings → Voice
assistants** → your assistant (or **Add assistant**) → **Conversation agent: Sara**. Then a Home
Assistant Voice Preview Edition, an ESPHome satellite, the Home Assistant phone or watch app, or a
wall tablet with Assist sends what you say to Sara and speaks her reply with that assistant's
text-to-speech.

**Google Home and Nest speakers** can't listen for Sara (Google closed its voice apps for third
parties in 2023, and "Hey Google" always goes to Google). They can **speak** for her: Home
Assistant's **Google Cast** integration finds them as `media_player` entities, and any
text-to-speech in Home Assistant can play on them. Two ways to use that:

- **Presence** (below): her greetings announced on a Nest speaker.
- **An automation or script**, for example a morning summary on the kitchen speaker
  (`sara.send_message` returns `reply`, and from 0.3.0 `spoken`, the same words ready for a speaker):

  ```yaml
  sequence:
    - action: sara.send_message
      data:
        text: "Give me a two-sentence summary of my day."
      response_variable: sara
    - action: tts.speak
      target:
        entity_id: tts.google_translate_en_com
      data:
        media_player_entity_id: media_player.kitchen_nest
        message: "{{ sara.spoken }}"
  ```

Noetrel's safety layer runs before any of it: the AI notice when due, crisis resources, the minors
block. A speaker reads exactly the reply the conversation in Noetrel shows.

## 4. Presence: she notices what happens at home

With direction 1 connected, **Settings → Connections → Apps and services → Home Assistant → Presence** (per companion,
off until you switch it on) lets her react when someone gets home or leaves (`person.…` or
`device_tracker.…`), at bedtime (a switch or `input_boolean` turning on, or a time while someone is
home) or when a light goes on in the morning. She says one short line of her own as a message on
your devices, an announcement on a Home Assistant speaker (`tts.speak` on a `media_player`, for
example a Nest), or both; announcements start with the AI notice every 3 hours. Each kind at most
once every few hours (3 by default), never in the quiet hours of *Calls from her*. Noetrel polls only
the chosen entities once a minute. Members of a household have no Home Assistant in 2.0, so presence
is the owner's. More: [VOICE_ASSISTANTS.md](VOICE_ASSISTANTS.md).

## Both at once

With both set up, you can say to a voice satellite "Sara, is the garage door open?" and she reads
it through direction 1. Changes she'd make that way need an approval, which Home Assistant
declines (see above): approve changes in the Noetrel app, or let Home Assistant's own assistant
handle device commands and use Sara for conversation.

## Switches on Today (2.7.1)

The Today page's Home tile shows your favourite devices (picked on that device). Lights, switches, fans,
`input_boolean`s and blinds / shades / shutters / curtains / awnings get an on/off switch: that's you
acting directly, so there is no approval card. Locks, alarms, climate, media players, garage doors, gates,
doors, windows and anything whose name sounds like one (garage, gate, door, lock, alarm, siren, security,
safe, vault) only show their state with *Ask Sara*, so her approval rules apply. Owner only; not on the
demo. API: `POST /api/home/entities/<entity_id>/toggle` → `{ id, name, state, was }`.
