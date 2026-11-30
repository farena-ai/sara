// F5 Easy start (src/easy-start.ts): the words of "Set it up for me" in the first-run guide, in the
// app's language. Pure (the app passes its t() in), so the tests run it in Node. The server keeps
// only step ids and failure codes; every word is here.

export const STEP_IDS = ['download-ollama', 'install-ollama', 'start-ollama', 'embed', 'chat'];
export const FAIL_CODES = ['offline', 'disk', 'source', 'install', 'start', 'pull', 'busy', 'private', 'interrupted', 'unknown'];

const OS = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

/**
 * T79: the graphics in plain words (src/local-models.ts Hardware.gpu / .graphics): `line` for the
 * machine line, `note` (may be '') for how Ollama uses it, or why the model is sized for the
 * processor. Shared by Easy start, Getting started's model step and Models → On this computer.
 */
export function graphicsWords(m, t) {
  const g = m.graphics;
  if (m.gpu) {
    const line = t('{name}, {gb} GB of graphics memory', { name: m.gpu.name, gb: m.gpu.vramGb });
    const runs = m.gpu.runs ?? g?.runs;
    if (runs === 'rocm') return { line, note: t('Ollama runs models on it through AMD ROCm. Keep the AMD graphics driver up to date.') };
    if (runs === 'vulkan' && m.platform === 'linux') return { line, note: t('Ollama runs models on it through Vulkan. If it does not, install the Vulkan driver for your system (Mesa); until then models run on the processor.') };
    if (runs === 'vulkan') return { line, note: t('Ollama runs models on it through Vulkan, which comes with the graphics driver.') };
    return { line, note: '' };
  }
  if (m.appleSilicon) {
    if (g?.vramGb) return { line: t('{name} (shares its memory with the graphics: about {gb} GB for a model)', { name: g.name, gb: g.vramGb }), note: '' };
    return { line: t('Apple silicon (shares its memory with the graphics)'), note: '' };
  }
  if (m.platform === 'darwin') return { line: t('Intel Mac'), note: t('On an Intel Mac, Ollama runs models on the processor, so a small model is picked.') };
  if (g) {
    if (g.shared) return { line: t('{name} (built into the processor)', { name: g.name }), note: t('It shares the main memory, so Ollama runs models on the processor here and a small model is picked.') };
    if (!g.vramGb) return { line: g.name, note: t('Its graphics memory could not be read, so the model is sized for the processor.') };
    return { line: t('{name}, {gb} GB of graphics memory', { name: g.name, gb: g.vramGb }), note: g.runs === 'none' ? t('Ollama cannot run models on it, so they run on the processor.') : t('That is too little for a model, so it runs on the processor.') };
  }
  return { line: t('No graphics card found'), note: '' };
}

/** The machine line: system, memory, graphics card, free disk. */
export function machineWords(m, t) {
  const out = [OS[m.platform] ?? m.platform];
  out.push(t('{gb} GB of memory', { gb: m.ramGb }));
  out.push(graphicsWords(m, t).line);
  if (typeof m.diskFreeGb === 'number') out.push(t('{gb} GB free on the disk', { gb: m.diskFreeGb }));
  return out;
}

/** One line of what would be downloaded, with its size. */
export function itemWords(id, plan, t) {
  if (id === 'download-ollama') return t('Ollama, the free program that runs models: {gb} GB', { gb: plan.ollama.exact ? plan.ollama.sizeGb : `~${plan.ollama.sizeGb}` });
  if (id === 'install-ollama') return t('Install Ollama (it is checked first: only the official one from ollama.com)');
  if (id === 'start-ollama') return t('Start Ollama');
  if (id === 'embed') return t('Memory search model {model}: {gb} GB', { model: plan.embed.model, gb: plan.embed.sizeGb });
  if (id === 'chat') return t('Talking model {model}: {gb} GB', { model: plan.chat.model, gb: plan.chat.sizeGb });
  return '';
}

/** What is happening now (with the step's percent when known). */
export function stepNow(id, percent, t) {
  const n = typeof percent === 'number' ? percent : null;
  if (id === 'download-ollama') return n === null ? t('Downloading Ollama…') : t('Downloading Ollama: {n}%', { n });
  if (id === 'install-ollama') return t('Installing Ollama…');
  if (id === 'start-ollama') return t('Starting Ollama…');
  if (id === 'embed') return n === null ? t('Downloading the memory search model…') : t('Downloading the memory search model: {n}%', { n });
  if (id === 'chat') return n === null ? t('Downloading the talking model…') : t('Downloading the talking model: {n}%', { n });
  return t('Getting ready…');
}

/** Why it stopped, in plain words, and what can be done. `retry`: Continue makes sense. `link`: offer ollama.com. */
export function failWords(code, t) {
  const w = {
    offline: { text: t('The download stopped: the internet connection dropped or is too slow. What was downloaded is kept.'), retry: true },
    disk: { text: t('There is not enough free space on this computer. Free some space or pick a smaller model, then press Continue.'), retry: true },
    source: { text: t('The download did not look like the official Ollama, so Sara did not open it. You can install Ollama yourself from ollama.com.'), retry: false, link: true },
    install: { text: t('Ollama did not install. Press Continue to try again, or install it yourself from ollama.com and then press Continue.'), retry: true, link: true },
    start: { text: t('Ollama is installed but did not start. Open the Ollama app yourself (or restart the computer), then press Continue.'), retry: true },
    pull: { text: t('Ollama could not download the model. Press Continue to try again; what was downloaded is kept.'), retry: true },
    busy: { text: t('Another model download is running. Wait until it is finished, then press Continue.'), retry: true },
    private: { text: t('"Nothing leaves this computer" is on, so nothing can be downloaded. Turn it off for the download, or use a model you already have.'), retry: false },
    interrupted: { text: t('The setup stopped when {brand} closed. Press Continue: it goes on where it left off.'), retry: true },
    unknown: { text: t('Something went wrong. Press Continue to try again, or use a cloud model for now.'), retry: true },
  };
  return w[code] ?? w.unknown;
}

/** The fixed words. */
export function easyWords(t) {
  return {
    title: t('Set it up for me'),
    intro: t('Sara can get everything a model on this computer needs: Ollama and the right models for it. It is free and stays private.'),
    weak: t('This computer is a bit small for a good model of its own: it would answer slowly. A free cloud model or your subscription answers in seconds.'),
    noDisk: t('There is not enough free space on this computer for a model of its own. A free cloud model or your subscription works right away.'),
    noPlatform: t('Sara can install Ollama for you on Windows and macOS. Here, install it from ollama.com, then press Check again.'),
    noPrivate: t('"Nothing leaves this computer" is on, so Ollama cannot be downloaded.'),
    willGet: t('What will be downloaded'),
    total: (gb, free) => (typeof free === 'number' ? t('About {gb} GB in all; {free} GB is free.', { gb, free }) : t('About {gb} GB in all.', { gb })),
    go: (gb) => t('Download and set up ({gb} GB)', { gb }),
    goNothing: t('Set it up'),
    anyway: t('Set it up here anyway'),
    cloud: t('Use a free cloud model or my subscription'),
    other: t('Another size'),
    official: t('Only from ollama.com. It can take a while; you can close this and come back.'),
    note: t('Nothing downloads until you press the button. You can cancel any time.'),
    cancel: t('Cancel'),
    cont: t('Continue'),
    stopped: t('Paused. Press Continue to go on where it left off.'),
    manual: t('Get Ollama from ollama.com ↗'),
    check: t('Check again'),
    looking: t('Looking at this computer…'),
    ready: (model) => t('Ready: she now thinks with {model}.', { model }),
    machine: t('This computer'),
  };
}
