// Receipt photos and PDFs for the Expenses Ask box. An upload waits in {DATA}/ui-state/expense-uploads/ under a random
// name until Claude has read it; a copy goes into the run's own folder (the only folder that run may read). On Save the
// receipt is kept in {DATA}/expenses/receipts/; on Cancel, or after a day, the waiting upload is removed.
// File names never come from the request: the extension is checked against a short list, the rest is random.
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RUN_ID } from '../routes.mjs';
import { writeData } from './table-write.mjs';
import { slugOf } from './people-book.mjs';

export const RECEIPT_EXT = Object.freeze(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'pdf']);
export const MAX_RECEIPT = 15 * 1024 * 1024;
export const MAX_RECEIPTS = 6;
const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z]{3,4})$/;
const dir = (dataDir) => join(dataDir, 'ui-state', 'expense-uploads');
export const receiptExt = (filename) => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(filename ?? '')); const e = m ? m[1].toLowerCase() : ''; return RECEIPT_EXT.includes(e) ? e : ''; };
// Real files start with these bytes (JPEG, PNG, GIF, WebP in RIFF, PDF, HEIC in an ftyp box).
const MAGIC = { jpg: [[0xff, 0xd8]], jpeg: [[0xff, 0xd8]], png: [[0x89, 0x50, 0x4e, 0x47]], gif: [[0x47, 0x49, 0x46]], webp: [[0x52, 0x49, 0x46, 0x46]], pdf: [[0x25, 0x50, 0x44, 0x46]] };
export function looksReal(ext, data) {
  if (ext === 'heic') return data.subarray(4, 8).toString('latin1') === 'ftyp';
  return (MAGIC[ext] ?? []).some((m) => m.every((b, i) => data[i] === b));
}

// Saves one upload; returns its name, or throws Error with a plain sentence.
export function saveReceipt(dataDir, filename, data) {
  const ext = receiptExt(filename);
  if (!ext) throw new Error('Only photos (JPG, PNG, WebP, HEIC) and PDF files can be read.');
  if (!data.length || data.length > MAX_RECEIPT) throw new Error('A receipt file must be under 15 MB.');
  if (!looksReal(ext, data)) throw new Error('This file is not a real photo or PDF.');
  const name = `${randomUUID()}.${ext}`;
  writeData(dataDir, ['ui-state', 'expense-uploads', name], data);
  return name;
}
export const isReceiptName = (n) => NAME.test(String(n ?? ''));
export function dropReceipt(dataDir, name) { if (isReceiptName(name)) rmSync(join(dir(dataDir), name), { force: true }); }
// Removes waiting uploads older than a day.
export function sweepReceipts(dataDir, now = Date.now()) {
  let names = [];
  try { names = readdirSync(dir(dataDir)); } catch { return; }
  for (const n of names) {
    try { if (isReceiptName(n) && now - statSync(join(dir(dataDir), n)).mtimeMs > 86400000) rmSync(join(dir(dataDir), n), { force: true }); } catch { /* gone already */ }
  }
}
// Copies the uploads into the run's folder: ['receipt-1.jpg', ...] as full paths.
export function copyReceiptsToRun(dataDir, stateDir, runId, names) {
  if (!new RegExp(`^${RUN_ID}$`).test(String(runId))) throw new Error('bad run');
  const runDir = join(stateDir, 'runs', runId);
  mkdirSync(runDir, { recursive: true });
  return names.filter(isReceiptName).map((n, i) => {
    const to = join(runDir, `receipt-${i + 1}.${NAME.exec(n)[1]}`);
    copyFileSync(join(dir(dataDir), n), to);
    return to;
  });
}
// Moves a waiting upload to {DATA}/expenses/receipts/<date>-<merchant>.<ext>; returns the path inside the data folder.
export function keepReceipt(dataDir, name, { date, merchant }) {
  if (!isReceiptName(name)) return '';
  const ext = NAME.exec(name)[1];
  const base = `${date}-${slugOf(merchant) || 'receipt'}`;
  let file = `${base}.${ext}`;
  for (let n = 2; ; n += 1) { try { statSync(join(dataDir, 'expenses', 'receipts', file)); file = `${base}-${n}.${ext}`; } catch { break; } }
  mkdirSync(join(dataDir, 'expenses', 'receipts'), { recursive: true, mode: 0o700 });
  copyFileSync(join(dir(dataDir), name), join(dataDir, 'expenses', 'receipts', file));
  dropReceipt(dataDir, name);
  return `expenses/receipts/${file}`;
}
