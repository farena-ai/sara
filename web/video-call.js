// Phase 69: the video call screen. A video call is the normal call (live or classic) shown as a
// full-window view of her moving portrait (the same Presence as the small call panel, moved in here,
// so lip-sync, blinking, breathing and sway carry over), with her current look as the backdrop, a
// timer, mute, camera, sound, captions and hang up.
//
// The owner's camera is off until they turn it on. Then a small self-view shows with a clear
// "Camera on" label and, only if the model on this call can look at pictures (the server says so),
// a still picture (at most 512 px, JPEG) goes to the server every few seconds or on "Look at this".
// Nothing is recorded or kept on this device; the server keeps no copy either (src/video.ts).
//
// 3.52 "Alive look": with loops made for her look, her picture plays them between her words (greet on
// connect, listen while you talk, a slower listen while she thinks, a laugh, idle or her mood's idle)
// and the A1 rig takes over while she speaks (web/call-stage.js, web/call-stage-logic.js). Without
// loops it is the picture above, unchanged. The camera path below is not touched by any of it.
import { avatarConfig, livingMounts } from './avatar.js';
import { CallStage, ensureAiLabel } from './call-stage.js';
import { laughIn } from './call-stage-logic.js';
import { serverText, t } from './naming.js';
import { RoomFaces } from './room-video.js';
import { CaptionLog, expressionFromText, fitWithin, formatCallTime, FramePacer, frameSig, SIG_H, SIG_W, sigChanged } from './video-logic.js';

const $ = (s) => document.getElementById(s);

export class VideoCallView {
  /**
   * @param {{ presence: object, home: HTMLElement, onEnd: () => void, onMute: (muted: boolean) => boolean,
   *   onSound: (on: boolean) => boolean, onMinimize: () => void, onLook: () => Promise<void>, onCue: (expression: string|null) => void,
   *   onApprovalBack?: (card: HTMLElement) => void }} o
   */
  constructor(o) {
    this.o = o;
    this.root = $('video-call');
    this.captions = new CaptionLog({ maxLines: 2, maxChars: 200 });
    this.active = false;
    this.muted = false;
    this.sound = true;
    this.showCaptions = localStorage.getItem('sara.vc.captions') !== '0';
    this.camera = null;
    this.stream = null;
    this.timer = null;
    this.pacer = null;
    this.sending = false;
    this.phases = {}; // the call's last status per source (live, vad, voice), also while this view is closed
    const presence = this.o.presence;
    const media = (q) => Boolean(globalThis.matchMedia?.(q)?.matches);
    this.stage = new CallStage({
      host: presence.root,
      root: this.root,
      // Loops only where her picture moves (her portrait); reduced motion: a calm rig, no loops.
      allowed: () => avatarConfig().motion === 'rig',
      reduced: () => media('(prefers-reduced-motion: reduce)') || document.documentElement.classList.contains('reduce-motion') || document.documentElement.dataset.motion === 'off',
      phone: () => media('(max-width: 767px), (pointer: coarse)'),
      regions: () => livingMounts().find((m) => m.host === presence.root)?.face?.regions ?? null,
    });
    // The AI companion label can't be taken off the call screen: put back if anything removes or hides it.
    this.labelGuard = new MutationObserver(() => this.active && this.#label());
    globalThis.addEventListener?.('resize', () => this.open && this.stage.place());
    $('vc-end').addEventListener('click', () => this.o.onEnd());
    $('vc-minimize').addEventListener('click', () => this.o.onMinimize());
    $('vc-mute').addEventListener('click', () => this.setMuted(!this.muted));
    $('vc-sound').addEventListener('click', () => this.setSound(!this.sound));
    $('vc-cc').addEventListener('click', () => this.setCaptions(!this.showCaptions));
    $('vc-camera').addEventListener('click', () => void (this.stream ? this.stopCamera() : this.startCamera()));
    $('vc-look').addEventListener('click', () => void this.o.onLook());
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.o.onMinimize();
    });
  }

  /**
   * Open the view for a call. `demo`: the demo server (camera off, refused there too). T192 `room`:
   * a voice room (a call in a group chat): its companions ({ id, name, color, face }), each with her
   * own face instead of the one portrait; no camera (the round takes no pictures).
   */
  async show({ conversationId, demo = false, name = 'Sara', status = '', room = null }) {
    // Back from "Voice only" in the same call: the timer and the call's picture limits carry on.
    const again = this.startedFor === conversationId;
    this.conversationId = conversationId;
    this.demo = demo;
    this.active = true;
    if (!again) {
      this.startedFor = conversationId;
      this.startedAt = Date.now();
      this.captions.clear();
    }
    this.roomFaces?.close();
    this.roomFaces = room ? new RoomFaces({ members: room, onChange: () => this.#renderRoom() }) : null;
    this.root.classList.toggle('vc-room-call', Boolean(this.roomFaces));
    this.#renderCaptions();
    $('vc-name').textContent = name;
    $('vc-status').textContent = status || t('Connecting…');
    $('vc-notice').hidden = true;
    this.root.hidden = false;
    document.body.classList.add('in-video-call');
    if (this.roomFaces) this.#renderRoom();
    else {
      $('vc-stage').append(this.o.presence.root);
      this.o.presence.root.classList.add('vc-presence');
    }
    this.#label();
    this.labelGuard.observe(this.root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    // Ringing/connecting: her portrait at once (the loops' first frame), idle/listen/greet preloading.
    if (!this.roomFaces) {
      this.stage.open({ again });
      for (const src of ['live', 'vad', 'voice']) if (this.phases[src]) this.stage.phase(this.phases[src], src);
    }
    this.backdrop();
    this.setMuted(false, true);
    this.setSound(true, true);
    this.setCaptions(this.showCaptions);
    this.#tick();
    this.timer = setInterval(() => this.#tick(), 1000);
    this.wake = await navigator.wakeLock?.request?.('screen').catch(() => null);
    if (this.roomFaces) {
      this.camera = { allowed: false, sees: false };
      this.#renderCamera(false);
    } else await this.refreshCamera(!again);
    $('vc-end').focus({ preventScroll: true });
  }

  /** T192: a voice room's state (web/room-call.js): whose voice plays, who is answering. */
  roomState(s) {
    this.roomFaces?.state(s);
  }

  /** T192: a piece of a companion's reply in a voice room: the captions with her name, her face's cue. */
  roomHer(id, piece) {
    const f = this.roomFaces;
    if (!f || !id) return;
    const head = f.captionHead(id);
    const last = this.captions.items.at(-1);
    if (head && last?.who === 'her' && !last.done) last.done = true;
    this.captions.her(head + String(piece ?? ''));
    this.#renderCaptions();
    f.her(id, piece);
  }

  /** T192: everyone in the room with her own face; whoever you hear ringed, whoever answers marked. */
  #renderRoom() {
    const f = this.roomFaces;
    if (!f || this.root.hidden) return;
    let list = $('vc-stage').querySelector('.vc-room');
    const tiles = f.tiles();
    if (!list || list.children.length !== tiles.length) {
      list?.remove();
      list = document.createElement('ul');
      list.className = 'vc-room';
      list.setAttribute('aria-label', t('Who is on the call'));
      list.dataset.n = String(tiles.length);
      for (const tile of tiles) {
        const li = document.createElement('li');
        li.className = `vc-room-member spk-${tile.color}`;
        li.dataset.member = tile.id;
        const img = document.createElement('img');
        img.className = 'vc-room-face';
        img.alt = '';
        img.decoding = 'async';
        if (tile.face) img.src = tile.face;
        const label = document.createElement('span');
        label.className = 'vc-room-name';
        label.textContent = tile.name;
        li.append(img, label);
        list.append(li);
      }
      $('vc-stage').append(list);
    }
    tiles.forEach((tile, i) => {
      const li = list.children[i];
      li.classList.toggle('speaking', tile.speaking);
      li.classList.toggle('writing', tile.writing);
      if (tile.cue) li.dataset.cue = tile.cue;
      else delete li.dataset.cue;
      li.setAttribute('aria-current', tile.speaking ? 'true' : 'false');
    });
    this.backdrop();
  }

  /** Close it (the call ended or became voice-only). The camera stops; the server forgets the call's pictures. */
  hide({ keepCall = false } = {}) {
    if (!keepCall) this.phases = {}; // the call is over (also when its video screen never opened)
    if (!this.active) return;
    this.active = keepCall;
    this.labelGuard.disconnect();
    // T192: a voice room's faces go; its portrait was never moved here.
    const room = Boolean(this.roomFaces);
    this.roomFaces?.close();
    this.roomFaces = null;
    this.root.classList.remove('vc-room-call');
    $('vc-stage').querySelector('.vc-room')?.remove();
    if (!room) this.stage.close({ keep: keepCall });
    this.stopCamera();
    clearInterval(this.timer);
    this.timer = null;
    this.root.hidden = true;
    document.body.classList.remove('in-video-call');
    if (!room) {
      this.o.presence.root.classList.remove('vc-presence');
      this.o.home.prepend(this.o.presence.root);
    }
    // R2b: a card still waiting for an OK goes back into the chat.
    for (const card of [...$('vc-approvals').children]) this.o.onApprovalBack?.(card);
    this.wake?.release?.().catch(() => {});
    this.wake = null;
    this.o.onCue(null);
    if (!keepCall) {
      this.active = false;
      this.startedFor = null;
      if (this.conversationId && !this.demo && !room) void fetch(`/api/video/${encodeURIComponent(this.conversationId)}/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    }
  }

  get open() {
    return !this.root.hidden;
  }

  /** Her current look fills the background (the same picture as her portrait, blurred). */
  backdrop() {
    // T192: a voice room: the face of whoever speaks (or answers) fills the background.
    if (this.roomFaces) {
      const face = this.roomFaces.backdrop;
      if (face && $('vc-backdrop').getAttribute('src') !== face) $('vc-backdrop').src = face;
      return;
    }
    const src = this.o.presence.base?.src;
    if (src && $('vc-backdrop').src !== src) $('vc-backdrop').src = src;
    // Her mood (or a passing cue): her mood's idle loop if there is one, else idle and the rig's mood.
    if (this.open) this.stage.mood(this.o.presence.expression);
  }

  /**
   * 3.52: what the call is doing, for her picture. `src` 'live': the live call's status (connecting,
   * listening, hearing, speaking); 'vad': a classic call's voice detection (listening, hearing,
   * thinking); 'voice': her voice on a classic call (speaking, silent).
   */
  phase(p, src) {
    if (p === 'off') return;
    this.phases[src] = p;
    if (this.open && !this.roomFaces) this.stage.phase(p, src);
  }

  #label() {
    const el = ensureAiLabel(this.root, document, t('AI companion'), t('Sara is an AI companion, not a person'));
    if (el && getComputedStyle(el).display === 'none') el.style.display = 'inline-flex';
    if (el && el.style.visibility === 'hidden') el.style.visibility = '';
  }

  /** R2b: an approval card on the call screen (the same card as in the chat; a tap answers it). */
  approval(card) {
    $('vc-approvals').append(card);
  }

  status(text) {
    $('vc-status').textContent = text ?? '';
  }

  /** The AI notice (at the start and every 3 hours) and crisis resources: shown on the call screen too. */
  notice(kind, text) {
    const el = $('vc-notice');
    el.textContent = text;
    el.dataset.kind = kind ?? '';
    el.hidden = false;
    clearTimeout(this.noticeTimer);
    // The AI notice stays a while; crisis help stays until the call ends.
    if (kind !== 'crisis') this.noticeTimer = setTimeout(() => (el.hidden = true), 12_000);
  }

  you(text, final) {
    if (this.roomFaces) this.roomFaces.captionOf = null;
    this.captions.you(text, final);
    this.#renderCaptions();
  }

  /** A piece of what she says (`raw`: with the live voice's tags, like [laugh], still in). */
  her(piece, raw) {
    this.captions.her(piece);
    this.#renderCaptions();
    // A laugh in her words: the laugh loop once (each laugh counted once, however it was split up).
    const line = this.captions.items.at(-1);
    if (line !== this.laughLine) [this.laughLine, this.laughFrom] = [line, 0];
    if (laughIn(raw) || laughIn(line?.text.slice(this.laughFrom))) {
      this.laughFrom = line?.text.length ?? 0;
      this.stage.laugh();
    }
    // Her face follows what she is saying, for a moment.
    const cue = expressionFromText(this.captions.items.at(-1)?.text.slice(-120));
    if (cue && cue !== this.cue) {
      this.cue = cue;
      this.o.onCue(cue);
      this.backdrop();
      clearTimeout(this.cueTimer);
      this.cueTimer = setTimeout(() => {
        this.cue = null;
        this.o.onCue(null);
        this.backdrop();
      }, 6000);
    }
  }

  herDone(text) {
    this.captions.herDone(text);
    this.#renderCaptions();
  }

  setMuted(on, quiet = false) {
    const ok = quiet ? on : this.o.onMute(on);
    this.muted = Boolean(ok);
    const b = $('vc-mute');
    b.setAttribute('aria-pressed', String(this.muted));
    b.querySelector('small').textContent = this.muted ? t('Unmute') : t('Mute');
    b.querySelector('span').textContent = this.muted ? '🔇' : '🎙️';
    b.title = this.muted ? t('Your microphone is off. Press to talk again.') : t('Turn your microphone off');
  }

  setSound(on, quiet = false) {
    const ok = quiet ? on : this.o.onSound(on);
    this.sound = Boolean(ok);
    const b = $('vc-sound');
    b.setAttribute('aria-pressed', String(!this.sound));
    b.querySelector('span').textContent = this.sound ? '🔊' : '🔈';
    b.querySelector('small').textContent = this.sound ? t('Sound') : t('Sound off');
  }

  setCaptions(on) {
    this.showCaptions = Boolean(on);
    localStorage.setItem('sara.vc.captions', on ? '1' : '0');
    $('vc-cc').setAttribute('aria-pressed', String(this.showCaptions));
    $('vc-captions').hidden = !this.showCaptions;
  }

  /** Asks the server whether camera pictures can reach her on this call (and starts its limits). */
  async refreshCamera(start = false) {
    const id = encodeURIComponent(this.conversationId);
    try {
      const res = await fetch(`/api/video/${id}${start && !this.demo ? '/start' : ''}`, start && !this.demo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {});
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(serverText(data, `HTTP ${res.status}`));
      this.camera = data.camera ?? { allowed: false, sees: false };
      this.settings = data.settings ?? { lookEvery: 10, perCall: 60 };
    } catch (err) {
      this.camera = { allowed: false, sees: false, message: err.message };
      this.settings = { lookEvery: 10, perCall: 60 };
    }
    // T155: described pictures (Grok) have their own, lower cap.
    const cap = this.camera?.describeCap ? Math.min(this.settings.perCall, this.camera.describeCap) : this.settings.perCall;
    if (start || !this.pacer) [this.pacer, this.lastSig] = [new FramePacer({ everySec: this.settings.lookEvery, perCall: cap }), null];
    this.#renderCamera();
  }

  /** True while camera pictures go to the server (a classic call then sends the newest with what you say). */
  get sendsFrames() {
    return Boolean(this.stream && this.camera?.allowed && !this.demo);
  }

  async startCamera() {
    if (this.stream || this.demo) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    } catch (err) {
      this.stream = null;
      this.#camNote(err?.name === 'NotAllowedError' ? t('Camera: permission denied.') : t('Camera: {message}', { message: err?.message ?? '' }));
      return;
    }
    const v = $('vc-self-video');
    v.srcObject = this.stream;
    await v.play().catch(() => {});
    // The server may have changed its mind (another model, a setting): ask again when turned on.
    await this.refreshCamera(false);
    this.#renderCamera();
  }

  stopCamera() {
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    const v = $('vc-self-video');
    if (v) v.srcObject = null;
    this.#renderCamera();
  }

  /** One picture to her (ask = "Look at this"). Returns true if it went. */
  async sendFrame(ask) {
    if (!this.sendsFrames || this.sending || !this.pacer) return false;
    const now = Date.now();
    if (ask ? !this.pacer.canAsk(now) : !this.pacer.due(now)) return false;
    const v = $('vc-self-video');
    if (!v.videoWidth) return false;
    // T155: a described picture (Grok) costs a picture-model call: automatic ones go only when the
    // picture changed noticeably since the last one (a tiny grey thumbnail, compared on this device).
    let sig = '';
    if (this.camera?.describedBy) {
      const s = document.createElement('canvas');
      [s.width, s.height] = [SIG_W, SIG_H];
      const g = s.getContext('2d', { willReadFrequently: true });
      g.drawImage(v, 0, 0, SIG_W, SIG_H);
      sig = frameSig(g.getImageData(0, 0, SIG_W, SIG_H).data);
      if (!ask && !sigChanged(this.lastSig, sig)) return false;
    }
    this.sending = true;
    this.pacer.mark(now);
    try {
      const { width, height } = fitWithin(v.videoWidth, v.videoHeight, 512);
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d').drawImage(v, 0, 0, width, height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.72));
      if (!blob) return false;
      const q = new URLSearchParams({ ...(ask ? { ask: '1' } : {}), ...(sig ? { sig } : {}) }).toString();
      const res = await fetch(`/api/video/${encodeURIComponent(this.conversationId)}/frame${q ? `?${q}` : ''}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // Refused for good (a safety pause, private mode, the cap): stop sending and say why.
        if (res.status === 403 || res.status === 409) this.camera = { ...this.camera, allowed: false, message: data.errorKey ?? data.error, params: data.params };
        else if (res.status === 429 && /already looked/.test(String(data.errorKey ?? ''))) this.pacer.sent = this.pacer.perCall;
        this.#camNote(serverText(data, `HTTP ${res.status}`));
        this.#renderCamera(false);
        return false;
      }
      this.lastSentAt = now;
      if (sig && (await res.json().catch(() => ({}))).described !== false) this.lastSig = sig;
      this.#renderCamera();
      return true;
    } finally {
      this.sending = false;
    }
  }

  #tick() {
    $('vc-time').textContent = formatCallTime(Date.now() - this.startedAt);
    if (this.stream && this.camera?.allowed && this.pacer?.due(Date.now())) void this.sendFrame(false);
  }

  #camNote(text) {
    const el = $('vc-cam-note');
    el.textContent = text;
    el.hidden = !text;
  }

  #renderCamera(note = true) {
    const on = Boolean(this.stream);
    const b = $('vc-camera');
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('small').textContent = on ? t('Camera off') : t('Camera');
    b.hidden = this.demo || Boolean(this.roomFaces);
    $('vc-self').hidden = !on;
    this.root.classList.toggle('camera-on', on);
    const sees = on && this.camera?.allowed;
    $('vc-cam-state').textContent = !on ? '' : sees ? t('● Camera on · she can see it') : t('● Camera on · only you see it');
    $('vc-look').hidden = !sees || !this.pacer?.left;
    if (!note) return;
    if (this.demo) return this.#camNote(t('The camera is off on the demo server.'));
    if (!on) return this.#camNote('');
    if (!this.camera?.allowed) return this.#camNote(this.camera?.message ? serverText({ errorKey: this.camera.message, params: this.camera.params }) : t('Only you see your camera.'));
    const every = this.settings?.lookEvery ? t('every {n} seconds', { n: this.settings.lookEvery }) : t('only when you press Look at this');
    if (this.camera.describedBy) {
      const vars = { reader: this.camera.describedBy, cap: this.pacer?.perCall ?? this.camera.describeCap ?? 20 };
      return this.#camNote(
        this.camera.paidPerPicture
          ? t('Pictures described by {reader}, paid per picture: one when you press Look at this or when the picture changes (up to {cap} this call). Nothing is recorded.', vars)
          : t('Grok voice can’t see pictures, so {reader} describes one to her when you press Look at this or when the picture changes (up to {cap} this call). Nothing is recorded.', vars),
      );
    }
    this.#camNote(t('She sees a still picture {every} (up to {cap} this call). Nothing is recorded.', { every, cap: this.settings?.perCall ?? 60 }));
  }

  #renderCaptions() {
    const box = $('vc-captions');
    box.replaceChildren(
      ...this.captions.lines().map((l) => {
        const p = document.createElement('p');
        p.className = `vc-line ${l.who}`;
        p.textContent = l.text;
        return p;
      }),
    );
  }
}
