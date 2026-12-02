import { parentPort, workerData } from 'node:worker_threads';
import { autoBackupTick, createBackup } from './backup.ts';

try {
    const { dataDir, task } = workerData;
    const value = task.kind === 'manual'
        ? createBackup(dataDir, task.outFile, task.opts)
        : autoBackupTick(dataDir, task.cfg, task.now, task.version);
    parentPort?.postMessage({ ok: true, value });
} catch (err) {
    // File paths, contents and raw operating-system errors never cross the worker boundary: only the
    // error's code (EACCES, ENOSPC, EIO ...), so the log can say why.
    const code = (err as NodeJS.ErrnoException)?.code;
    parentPort?.postMessage({ ok: false, ...(typeof code === 'string' && /^E[A-Z]{2,15}$/.test(code) ? { code } : {}) });
} finally {
    parentPort?.close();
}
