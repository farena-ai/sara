// T79 / F5 Easy start, more: AMD and Intel graphics are found (Windows registry, Linux /sys/class/drm,
// rocm-smi), Apple silicon's shared memory counts as its graphics memory, and the model is sized with
// what Ollama really runs on (CUDA, ROCm for the listed AMD cards, Vulkan for the rest, the processor
// for graphics built into it). Fake command output and a fake /sys stand in for other computers; one
// test looks at this computer for real and only checks that what it says hangs together.
import assert from 'node:assert/strict';
import test from 'node:test';
import { easyPlan } from '../src/easy-start.ts';
import { bestGraphics, detectHardware, graphicsOf, ollamaRuns, parseLspci, parseRocmSmi, parseWindowsGraphics, sharedGraphics, vendorOf, type Hardware, type OllamaStatus, type SysFs } from '../src/local-models.ts';
import { graphicsWords, machineWords } from '../web/easy-start-words.js';

const none: OllamaStatus = { found: false, url: 'http://127.0.0.1:11434', models: [] };
const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k]));
const GiB = 1024 ** 3;

/** A Windows PC without nvidia-smi; `adapters` is what the registry query prints. */
const windows = (adapters: string, cpuName = 'AMD Ryzen 7 7700X') =>
  detectHardware({
    platform: 'win32',
    arch: 'x64',
    totalmem: 32 * GiB,
    cpus: Array.from({ length: 16 }, () => ({ model: cpuName })),
    exec: async (file, args) => {
      if (file === 'nvidia-smi') throw new Error('not found');
      assert.equal(file, 'powershell.exe');
      assert.match(args.at(-1) ?? '', /HardwareInformation\.qwMemorySize/, 'the registry, not WMI AdapterRAM (it stops at 4 GB)');
      return adapters;
    },
  });

/** A fake /sys/class/drm. */
function sysfs(files: Record<string, string>): SysFs {
  return {
    list: (dir) => [...new Set(Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split('/')[0]))],
    read: (path) => files[path] ?? null,
  };
}
const linux = (files: Record<string, string>, out: Record<string, string> = {}, cpuName = 'AMD Ryzen 9 7950X') =>
  detectHardware({
    platform: 'linux',
    arch: 'x64',
    totalmem: 64 * GiB,
    cpus: Array.from({ length: 16 }, () => ({ model: cpuName })),
    sysfs: sysfs(files),
    exec: async (file) => {
      if (file in out) return out[file];
      throw new Error('not found');
    },
  });
const amdCard = (n: number, vramBytes: number, slot = `0${n + 3}:00.0`) => ({
  [`/sys/class/drm/card${n}/device/vendor`]: '0x1002',
  [`/sys/class/drm/card${n}/device/mem_info_vram_total`]: String(vramBytes),
  [`/sys/class/drm/card${n}/device/uevent`]: `DRIVER=amdgpu\nPCI_SLOT_NAME=0000:${slot}`,
});

const plan = (hw: Hardware) => easyPlan({ hw, ollama: none, installed: false, diskFreeGb: 500, ollamaSizeGb: 1.8 });

test('T79 Windows: AMD and Intel cards from the registry, with their real memory (more than 4 GB)', async () => {
  // An RX 7900 XTX: 24 GB from qwMemorySize (MemorySize stops at 4 GB). ROCm on Windows.
  let hw = await windows('AMD Radeon RX 7900 XTX|PCI\\VEN_1002&DEV_744C|25753026560|4293918720\r\nMicrosoft Basic Render Driver|ROOT\\BasicRender||\r\n');
  assert.deepEqual(hw.gpu, { name: 'AMD Radeon RX 7900 XTX', vramGb: 24, vendor: 'amd', runs: 'rocm' });
  assert.equal(hw.basis, 'gpu');
  assert.equal(hw.budgetGb, 24);
  assert.equal(plan(hw).chat.model, 'qwen3.8:27b', 'sized for 24 GB');
  // An RX 9070 XT is not on Ollama's ROCm list for Windows: Vulkan (in the driver), still the card.
  hw = await windows('AMD Radeon RX 9070 XT|PCI\\VEN_1002&DEV_7550|17163091968|4293918720\r\n');
  assert.equal(hw.gpu?.runs, 'vulkan');
  assert.equal(plan(hw).chat.model, 'gpt-oss:20b', 'sized for 16 GB');
  // Intel Arc B580 (12 GB) through Vulkan; the laptop's own UHD graphics lose to it.
  hw = await windows('Intel(R) UHD Graphics 770|PCI\\VEN_8086&DEV_A780|134217728|134217728\r\nIntel(R) Arc(TM) B580 Graphics|PCI\\VEN_8086&DEV_E20B|12868124672|4293918720\r\n', 'Intel Core i7-14700K');
  assert.deepEqual(hw.gpu, { name: 'Intel(R) Arc(TM) B580 Graphics', vramGb: 12, vendor: 'intel', runs: 'vulkan' });
  assert.equal(plan(hw).chat.model, 'gemma4:12b');
  // No qwMemorySize (an old driver): the 4 GB MemorySize is the best there is.
  hw = await windows('AMD Radeon RX 580 Series|PCI\\VEN_1002&DEV_67DF||4293918720\r\n');
  assert.equal(hw.gpu?.vramGb, 4);
  assert.equal(hw.gpu?.runs, 'vulkan');
});

test('T79 graphics built into the processor share the memory: the model is sized for the processor', async () => {
  // Intel UHD only: found and named, but no GPU budget.
  let hw = await windows('Intel(R) UHD Graphics|PCI\\VEN_8086&DEV_9A49|134217728|134217728\r\n', 'Intel Core i5-1135G7');
  assert.equal(hw.gpu, undefined);
  assert.equal(hw.basis, 'cpu');
  assert.equal(hw.graphics?.shared, true);
  assert.equal(hw.graphics?.used, false);
  assert.equal(plan(hw).path, 'cpu');
  assert.equal(plan(hw).chat.model, 'qwen3.5:4b', 'the processor table');
  // An AMD laptop's "Radeon(TM) Graphics" (2 GB set aside): the processor too.
  hw = await windows('AMD Radeon(TM) Graphics|PCI\\VEN_1002&DEV_15BF|2147483648|2147483648\r\n', 'AMD Ryzen 7 7840U');
  assert.equal(hw.basis, 'cpu');
  assert.equal(hw.graphics?.shared, true);
  // A Ryzen AI Max with 64 GB set aside for its Radeon 8060S: that memory is the graphics' own.
  hw = await windows('AMD Radeon(TM) 8060S Graphics|PCI\\VEN_1002&DEV_1586|68719476736|4293918720\r\n', 'AMD Ryzen AI Max+ 395 w/ Radeon 8060S');
  assert.equal(hw.basis, 'gpu');
  assert.equal(hw.gpu?.runs, 'vulkan', 'Windows: Vulkan (ROCm on Windows lists no Ryzen AI)');
  // Names alone.
  assert.equal(sharedGraphics('Intel(R) Arc(TM) Graphics', 'intel', 0), true, 'Meteor Lake built-in Arc');
  assert.equal(sharedGraphics('Intel(R) Arc(TM) 140V GPU (16GB)', 'intel', 0), true, 'Lunar Lake built-in Arc');
  assert.equal(sharedGraphics('Intel(R) Arc(TM) A770 Graphics', 'intel', 16), false);
  assert.equal(sharedGraphics('AMD Radeon 780M Graphics', 'amd', 0.5), true);
  assert.equal(sharedGraphics('AMD Radeon PRO W7900', 'amd', 48), false);
});

test('T79 the registry text: vendors, virtual adapters never picked, the biggest card Ollama uses first', () => {
  const list = parseWindowsGraphics('AMD Radeon(TM) Graphics|PCI\\VEN_1002&DEV_13C0|2147483648|2147483648\nNVIDIA GeForce RTX 5090|pci\\ven_10de&dev_2b85|34190917632|4293918720\nParsec Virtual Display Adapter|ROOT\\Parsec|0|0\n\n');
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((g) => g.vendor), ['amd', 'nvidia', 'other']);
  assert.equal(list[2].runs, 'none');
  assert.deepEqual(bestGraphics(list), { name: 'NVIDIA GeForce RTX 5090', vramGb: 31.8, vendor: 'nvidia', shared: false, runs: 'cuda', used: true });
  assert.equal(vendorOf('', '0x8086'), 'intel');
  assert.equal(vendorOf('', 'ROOT\\BasicRender'), 'other', 'no PCI vendor id in a virtual adapter');
  assert.equal(vendorOf('Radeon RX 6600'), 'amd');
});

test("T79 Ollama's real support: ROCm only for its listed AMD cards, Vulkan for the rest, nothing on an Intel Mac", () => {
  const amd = (name: string, shared = false) => ({ name, vendor: 'amd' as const, shared });
  assert.equal(ollamaRuns(amd('Radeon RX 7900 XTX'), 'win32'), 'rocm');
  assert.equal(ollamaRuns(amd('Radeon RX 6800 XT'), 'win32'), 'vulkan', 'Windows ROCm has no RX 6000');
  assert.equal(ollamaRuns(amd('Radeon RX 6800 XT'), 'linux'), 'rocm');
  assert.equal(ollamaRuns(amd('Radeon RX 9070 XT'), 'linux'), 'rocm');
  assert.equal(ollamaRuns(amd('Radeon RX 6700 XT'), 'linux'), 'vulkan');
  assert.equal(ollamaRuns(amd('Radeon PRO W7800'), 'win32'), 'rocm');
  assert.equal(ollamaRuns(amd('Radeon 8060S Graphics', true), 'linux', 'AMD Ryzen AI Max+ 395'), 'rocm');
  assert.equal(ollamaRuns(amd('Radeon 780M Graphics', true), 'linux', 'AMD Ryzen 7 7840U'), 'vulkan');
  assert.equal(ollamaRuns({ name: 'Intel Arc A770', vendor: 'intel', shared: false }, 'linux'), 'vulkan');
  assert.equal(ollamaRuns(amd('Radeon Pro 5500M'), 'darwin'), 'none', 'an Intel Mac: the processor');
  assert.equal(ollamaRuns({ name: 'Apple M3', vendor: 'apple', shared: true }, 'darwin'), 'metal');
  assert.equal(graphicsOf('Radeon RX 7600', 0, 'amd', 'linux').used, false, 'memory unknown: not sized from it');
});

test('T79 Linux: /sys/class/drm, the name from rocm-smi or lspci, the memory from amdgpu', async () => {
  // rocm-smi is there: its name; amdgpu's memory.
  let hw = await linux({ ...amdCard(0, 17163091968) }, { 'rocm-smi': JSON.stringify({ card0: { 'Card Series': 'Radeon RX 7800 XT', 'Card Vendor': 'AMD' } }) });
  assert.deepEqual(hw.gpu, { name: 'Radeon RX 7800 XT', vramGb: 16, vendor: 'amd', runs: 'rocm' });
  // No rocm-smi: lspci's name; an RX 6700 XT runs through Vulkan.
  hw = await linux({ ...amdCard(1, 12868124672, '0a:00.0') }, { lspci: '0a:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 22 [Radeon RX 6700/6700 XT/6750 XT / 6800M/6850M XT]" -r c1 "Sapphire" "Device e445"\n' });
  assert.equal(hw.gpu?.name, 'AMD Radeon RX 6700/6700 XT/6750 XT / 6800M/6850M XT');
  assert.equal(hw.gpu?.runs, 'vulkan');
  assert.equal(hw.gpu?.vramGb, 12);
  // Intel graphics without their own memory in /sys: named, the processor is used.
  hw = await linux({ '/sys/class/drm/card0/device/vendor': '0x8086', '/sys/class/drm/card0/device/uevent': 'PCI_SLOT_NAME=0000:00:02.0', '/sys/class/drm/card0-eDP-1/status': 'connected' }, { lspci: '00:02.0 "VGA compatible controller" "Intel Corporation" "Alder Lake-P GT2 [Iris Xe Graphics]" -r 0c\n' });
  assert.equal(hw.gpu, undefined);
  assert.equal(hw.graphics?.name, 'Intel Iris Xe Graphics');
  assert.equal(hw.basis, 'cpu');
  // Nothing in /sys (a container): no graphics, no throw.
  hw = await linux({});
  assert.equal(hw.graphics, undefined);
  assert.equal(hw.basis, 'cpu');
  assert.deepEqual(parseRocmSmi('not json'), []);
  assert.equal(parseLspci('garbage').size, 0);
});

test('T79 macOS: Apple silicon shares its memory (counted as its graphics memory); an Intel Mac uses the processor', async () => {
  const mac = (arch: string) =>
    detectHardware({
      platform: 'darwin',
      arch,
      totalmem: 0,
      cpus: [{ model: arch === 'arm64' ? 'Apple M3 Pro' : 'Intel(R) Core(TM) i9-9880H' }],
      exec: async (_f, args) => (args.includes('hw.memsize') ? String(36 * GiB) : args.includes('machdep.cpu.brand_string') ? 'Apple M3 Pro\n' : ''),
    });
  let hw = await mac('arm64');
  assert.equal(hw.basis, 'unified');
  assert.equal(hw.budgetGb, 16.2);
  assert.deepEqual(hw.graphics, { name: 'Apple M3 Pro', vramGb: 16.2, vendor: 'apple', shared: true, runs: 'metal', used: true });
  assert.equal(plan(hw).chat.model, 'gpt-oss:20b');
  hw = await mac('x64');
  assert.equal(hw.basis, 'cpu');
  assert.equal(hw.graphics, undefined);
});

test('T79 the words: how Ollama uses the graphics, or why the processor is used', () => {
  const w = (m: Record<string, unknown>) => graphicsWords(m, t);
  assert.deepEqual(w({ platform: 'win32', gpu: { name: 'RTX 5090', vramGb: 31.8, runs: 'cuda' } }), { line: 'RTX 5090, 31.8 GB of graphics memory', note: '' });
  assert.match(w({ platform: 'win32', gpu: { name: 'RX 7900 XTX', vramGb: 24, runs: 'rocm' } }).note, /AMD ROCm/);
  assert.match(w({ platform: 'win32', gpu: { name: 'Arc B580', vramGb: 12, runs: 'vulkan' } }).note, /Vulkan, which comes with the graphics driver/);
  assert.match(w({ platform: 'linux', gpu: { name: 'RX 6700 XT', vramGb: 12, runs: 'vulkan' } }).note, /install the Vulkan driver/);
  assert.deepEqual(w({ platform: 'win32', graphics: { name: 'Intel(R) UHD Graphics', vramGb: 0.1, shared: true, runs: 'vulkan', used: false } }).line, 'Intel(R) UHD Graphics (built into the processor)');
  assert.match(w({ platform: 'win32', graphics: { name: 'Intel(R) UHD Graphics', vramGb: 0.1, shared: true } }).note, /runs models on the processor/);
  assert.match(w({ platform: 'linux', graphics: { name: 'Intel graphics', vramGb: 0, shared: false } }).note, /could not be read/);
  assert.match(w({ platform: 'darwin', appleSilicon: false }).note, /Intel Mac/);
  assert.equal(w({ platform: 'darwin', appleSilicon: true, graphics: { name: 'Apple M3 Pro', vramGb: 16.2 } }).line, 'Apple M3 Pro (shares its memory with the graphics: about 16.2 GB for a model)');
  assert.equal(w({ platform: 'win32' }).line, 'No graphics card found');
  assert.deepEqual(machineWords({ platform: 'win32', ramGb: 16, graphics: { name: 'AMD Radeon(TM) Graphics', vramGb: 2, shared: true }, diskFreeGb: 100 }, t), ['Windows', '16 GB of memory', 'AMD Radeon(TM) Graphics (built into the processor)', '100 GB free on the disk']);
});

test('T79 this computer, for real: what it finds hangs together (never throws)', async () => {
  const hw = await detectHardware();
  if (hw.gpu) {
    assert.equal(hw.basis, 'gpu');
    assert.equal(hw.budgetGb, hw.gpu.vramGb);
    assert.notEqual(hw.gpu.runs, 'none');
  }
  if (hw.graphics?.used && hw.graphics.vendor !== 'apple') assert.ok(hw.gpu, 'graphics Ollama uses are the GPU budget');
  if (hw.graphics && !hw.graphics.used) assert.equal(hw.basis, 'cpu');
});
