import { toRaw } from 'vue';
import type { ModelFormat, ModelModeration, ModelQuality, ResolutionTier } from '@/types/model';
import type { TaskReferenceImage } from '@/types/task';

export const STUDIO_DRAFT_STORAGE_KEY = 'gpt_image_studio_draft';
export const STUDIO_DRAFT_DB_NAME = 'ImageStudioDraftDB';
const STUDIO_DRAFT_DB_VERSION = 1;
const STUDIO_DRAFT_STORE = 'reference_images';
const STUDIO_DRAFT_KEY = 'current';
const DRAFT_VERSION = 1;

const VALID_RESOLUTIONS = new Set<ResolutionTier>(['auto', '1k', '2k', '4k']);
const VALID_FORMATS = new Set<ModelFormat>(['png', 'jpeg', 'webp', 'gif', 'svg']);
const VALID_MODERATIONS = new Set<ModelModeration>(['auto', 'low']);

export interface StudioDraftSettings {
  version: number;
  prompt: string;
  resolution: ResolutionTier;
  aspectRatio: string;
  sizeWidth: number | null;
  sizeHeight: number | null;
  hasManualSize: boolean;
  quality: ModelQuality;
  format: ModelFormat;
  transparent: boolean;
  moderation: ModelModeration;
  outputCompression?: number;
  frameCount?: number;
  frameDurationMs?: number;
  count: number;
}

export type StudioDraftSettingsInput = Omit<StudioDraftSettings, 'version'>;

interface StoredReferenceImage {
  id: string;
  name: string;
  type: string;
  lastModified: number;
  bytes: ArrayBuffer;
  width?: number;
  height?: number;
  ratio?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let cachedFactory: IDBFactory | null = null;
let saveQueue: Promise<void> = Promise.resolve();
let latestSaveTicket = 0;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toOptionalPositiveDim(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  return undefined;
}

function toOptionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function loadStudioDraftSettings(): Partial<StudioDraftSettingsInput> | null {
  try {
    const rawText = localStorage.getItem(STUDIO_DRAFT_STORAGE_KEY);
    if (!rawText) return null;
    const raw: unknown = JSON.parse(rawText);
    if (!isPlainObject(raw)) return null;

    const result: Partial<StudioDraftSettingsInput> = {};

    if (typeof raw.prompt === 'string') {
      result.prompt = raw.prompt;
    }
    if (typeof raw.resolution === 'string' && VALID_RESOLUTIONS.has(raw.resolution as ResolutionTier)) {
      result.resolution = raw.resolution as ResolutionTier;
    }
    if (typeof raw.aspectRatio === 'string' && raw.aspectRatio.trim().length > 0) {
      result.aspectRatio = raw.aspectRatio.trim();
    }

    const width = toOptionalPositiveDim(raw.sizeWidth);
    const height = toOptionalPositiveDim(raw.sizeHeight);
    if (width === null && height === null) {
      result.sizeWidth = null;
      result.sizeHeight = null;
      result.hasManualSize = false;
    } else if (typeof width === 'number' && typeof height === 'number') {
      result.sizeWidth = width;
      result.sizeHeight = height;
      result.hasManualSize = typeof raw.hasManualSize === 'boolean' ? raw.hasManualSize : true;
    }

    if (typeof raw.quality === 'string' && raw.quality.trim().length > 0) {
      result.quality = raw.quality.trim();
    }
    if (typeof raw.format === 'string' && VALID_FORMATS.has(raw.format as ModelFormat)) {
      result.format = raw.format as ModelFormat;
    }
    if (typeof raw.transparent === 'boolean') {
      result.transparent = raw.transparent;
    }
    if (typeof raw.moderation === 'string' && VALID_MODERATIONS.has(raw.moderation as ModelModeration)) {
      result.moderation = raw.moderation as ModelModeration;
    }

    const outputCompression = toOptionalFiniteNumber(raw.outputCompression);
    if (outputCompression !== undefined) result.outputCompression = outputCompression;

    const frameCount = toOptionalFiniteNumber(raw.frameCount);
    if (frameCount !== undefined) result.frameCount = frameCount;

    const frameDurationMs = toOptionalFiniteNumber(raw.frameDurationMs);
    if (frameDurationMs !== undefined) result.frameDurationMs = frameDurationMs;

    const count = toOptionalFiniteNumber(raw.count);
    if (count !== undefined && count >= 1) {
      result.count = Math.floor(count);
    }

    return result;
  } catch (error) {
    console.error('Failed to load studio draft settings:', error);
    return null;
  }
}

export function saveStudioDraftSettings(settings: StudioDraftSettingsInput): void {
  try {
    const payload: StudioDraftSettings = {
      version: DRAFT_VERSION,
      ...settings
    };
    localStorage.setItem(STUDIO_DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.error('Failed to persist studio draft settings:', error);
  }
}

function getDraftDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise && cachedFactory === indexedDB) return dbPromise;

  const factory = indexedDB;
  cachedFactory = factory;
  const currentPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(STUDIO_DRAFT_DB_NAME, STUDIO_DRAFT_DB_VERSION);

    request.onerror = () => {
      if (dbPromise === currentPromise) dbPromise = null;
      reject(request.error);
    };

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STUDIO_DRAFT_STORE)) {
        db.createObjectStore(STUDIO_DRAFT_STORE);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise === currentPromise) dbPromise = null;
      };
      db.onclose = () => {
        if (dbPromise === currentPromise) dbPromise = null;
      };
      resolve(db);
    };
  });
  dbPromise = currentPromise;
  return currentPromise;
}

async function writeReferenceRecords(records: StoredReferenceImage[]): Promise<void> {
  const db = await getDraftDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STUDIO_DRAFT_STORE, 'readwrite');
    const store = tx.objectStore(STUDIO_DRAFT_STORE);
    if (records.length === 0) {
      store.delete(STUDIO_DRAFT_KEY);
    } else {
      store.put(records, STUDIO_DRAFT_KEY);
    }
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('保存草稿参考图失败'));
    tx.onerror = () => reject(tx.error || new Error('保存草稿参考图失败'));
  });
}

/**
 * 串行持久化输入区参考图；新快照入队时跳过未落盘的旧快照，避免乱序写入回滚最新状态。
 * 像素读取必须在 IndexedDB 事务开启前完成，防止异步等待导致事务提前结束。
 */
export function saveStudioDraftReferenceImages(images: ReadonlyArray<TaskReferenceImage>): Promise<void> {
  const ticket = ++latestSaveTicket;
  const snapshot = images.map((img) => ({
    id: img.id,
    file: toRaw(img.file),
    width: img.width,
    height: img.height,
    ratio: img.ratio
  }));

  const run = async () => {
    if (ticket !== latestSaveTicket) return;
    const records: StoredReferenceImage[] = [];
    for (const item of snapshot) {
      if (!(item.file instanceof Blob) || item.file.size === 0) continue;
      const bytes = await item.file.arrayBuffer();
      if (ticket !== latestSaveTicket) return;
      const file = item.file instanceof File ? item.file : null;
      records.push({
        id: item.id,
        name: file?.name || 'reference.png',
        type: item.file.type || 'image/png',
        lastModified: file?.lastModified ?? Date.now(),
        bytes,
        width: toOptionalFiniteNumber(item.width),
        height: toOptionalFiniteNumber(item.height),
        ratio: typeof item.ratio === 'string' && item.ratio.trim().length > 0 ? item.ratio.trim() : undefined
      });
    }
    if (ticket !== latestSaveTicket) return;
    await writeReferenceRecords(records);
  };

  saveQueue = saveQueue.then(run, run).catch((error) => {
    console.error('Failed to persist studio draft reference images:', error);
  });
  return saveQueue;
}

/**
 * 读取已保存的参考图文件与尺寸元数据。
 * 仅返回尚未创建 previewUrl 的条目，由调用方在确认作用域仍有效后创建对象 URL。
 */
export async function loadStudioDraftReferenceImages(): Promise<TaskReferenceImage[]> {
  try {
    const db = await getDraftDB();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STUDIO_DRAFT_STORE, 'readonly');
      const req = tx.objectStore(STUDIO_DRAFT_STORE).get(STUDIO_DRAFT_KEY);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error || new Error('读取草稿参考图失败'));
      tx.onerror = () => reject(tx.error || new Error('读取草稿参考图失败'));
    });

    if (!Array.isArray(raw)) return [];
    const results: TaskReferenceImage[] = [];
    for (const entry of raw) {
      if (!isPlainObject(entry)) continue;
      if (!(entry.bytes instanceof ArrayBuffer) || entry.bytes.byteLength === 0) continue;
      const type = typeof entry.type === 'string' && entry.type.startsWith('image/') ? entry.type : '';
      if (!type) continue;
      const name = typeof entry.name === 'string' && entry.name.length > 0 ? entry.name : 'reference.png';
      const lastModified = toOptionalFiniteNumber(entry.lastModified) ?? Date.now();
      const file = new File([entry.bytes], name, { type, lastModified });
      const width = toOptionalFiniteNumber(entry.width);
      const height = toOptionalFiniteNumber(entry.height);
      results.push({
        id: typeof entry.id === 'string' ? entry.id : '',
        file,
        previewUrl: '',
        width: width !== undefined && width > 0 ? width : undefined,
        height: height !== undefined && height > 0 ? height : undefined,
        ratio: typeof entry.ratio === 'string' && entry.ratio.trim().length > 0 ? entry.ratio.trim() : undefined
      });
    }
    return results;
  } catch (error) {
    console.error('Failed to load studio draft reference images:', error);
    return [];
  }
}

export function clearStudioDraft(): Promise<void> {
  try {
    localStorage.removeItem(STUDIO_DRAFT_STORAGE_KEY);
  } catch (error) {
    console.error('Failed to clear studio draft settings:', error);
  }
  const ticket = ++latestSaveTicket;
  const run = async () => {
    if (ticket !== latestSaveTicket) return;
    await writeReferenceRecords([]);
  };
  saveQueue = saveQueue.then(run, run).catch((error) => {
    console.error('Failed to clear studio draft reference images:', error);
  });
  return saveQueue;
}
