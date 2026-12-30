import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { reactive } from 'vue';
import {
  STUDIO_DRAFT_STORAGE_KEY,
  clearStudioDraft,
  loadStudioDraftReferenceImages,
  loadStudioDraftSettings,
  saveStudioDraftReferenceImages,
  saveStudioDraftSettings
} from './studioDraft';
import type { TaskReferenceImage } from '@/types/task';

function makeRefImage(
  name: string,
  content: string,
  type = 'image/png',
  meta?: Partial<Pick<TaskReferenceImage, 'id' | 'width' | 'height' | 'ratio'>> & { lastModified?: number }
): TaskReferenceImage {
  const file = new File([content], name, {
    type,
    lastModified: meta?.lastModified ?? 1700000000000
  });
  return {
    id: meta?.id ?? `ref_${name}`,
    file,
    previewUrl: `blob:${name}`,
    width: meta?.width,
    height: meta?.height,
    ratio: meta?.ratio
  };
}

describe('studioDraft 存储模块', () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal('indexedDB', new IDBFactory());
    await clearStudioDraft();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('完整保存并还原工作台标量配置（含自动尺寸与手动尺寸）', () => {
    saveStudioDraftSettings({
      prompt: '赛博朋克雨夜街道',
      resolution: '2k',
      aspectRatio: '16:9',
      sizeWidth: 2048,
      sizeHeight: 1152,
      hasManualSize: true,
      quality: 'high',
      format: 'webp',
      transparent: true,
      moderation: 'auto',
      outputCompression: 85,
      frameCount: 12,
      frameDurationMs: 250,
      count: 3
    });

    expect(loadStudioDraftSettings()).toEqual({
      prompt: '赛博朋克雨夜街道',
      resolution: '2k',
      aspectRatio: '16:9',
      sizeWidth: 2048,
      sizeHeight: 1152,
      hasManualSize: true,
      quality: 'high',
      format: 'webp',
      transparent: true,
      moderation: 'auto',
      outputCompression: 85,
      frameCount: 12,
      frameDurationMs: 250,
      count: 3
    });

    saveStudioDraftSettings({
      prompt: '',
      resolution: 'auto',
      aspectRatio: 'reference',
      sizeWidth: null,
      sizeHeight: null,
      hasManualSize: false,
      quality: 'medium',
      format: 'jpeg',
      transparent: false,
      moderation: 'low',
      count: 1
    });

    expect(loadStudioDraftSettings()).toEqual({
      prompt: '',
      resolution: 'auto',
      aspectRatio: 'reference',
      sizeWidth: null,
      sizeHeight: null,
      hasManualSize: false,
      quality: 'medium',
      format: 'jpeg',
      transparent: false,
      moderation: 'low',
      count: 1
    });
  });

  it('容忍损坏的 JSON 和非法字段值，不抛出异常且过滤半残尺寸', () => {
    localStorage.setItem(STUDIO_DRAFT_STORAGE_KEY, '{invalid-json');
    expect(loadStudioDraftSettings()).toBeNull();

    localStorage.setItem(STUDIO_DRAFT_STORAGE_KEY, JSON.stringify({
      prompt: 123,
      resolution: '99k',
      aspectRatio: '   ',
      sizeWidth: 1024,
      sizeHeight: null,
      hasManualSize: true,
      format: 'bmp',
      moderation: 'strict',
      count: -2,
      outputCompression: 'fast'
    }));

    expect(loadStudioDraftSettings()).toEqual({});
  });

  it('将参考图二进制与元数据写入 IndexedDB 并无损重建 File', async () => {
    const img1 = reactive(makeRefImage('first.png', 'png-bytes-1', 'image/png', {
      id: 'r1', width: 1920, height: 1080, ratio: '16:9', lastModified: 1711111111000
    }));
    const img2 = makeRefImage('second.webp', 'webp-bytes-2', 'image/webp', {
      id: 'r2', width: 800, height: 1200, ratio: '2:3', lastModified: 1722222222000
    });
    const emptyFile = makeRefImage('empty.png', '', 'image/png', { id: 'r3' });

    await saveStudioDraftReferenceImages([img1, img2, emptyFile]);
    const restored = await loadStudioDraftReferenceImages();

    expect(restored).toHaveLength(2);
    expect(restored[0].file.name).toBe('first.png');
    expect(restored[0].file.type).toBe('image/png');
    expect(restored[0].file.lastModified).toBe(1711111111000);
    expect(await restored[0].file.text()).toBe('png-bytes-1');
    expect(restored[0]).toMatchObject({ width: 1920, height: 1080, ratio: '16:9', previewUrl: '' });

    expect(restored[1].file.name).toBe('second.webp');
    expect(restored[1].file.type).toBe('image/webp');
    expect(await restored[1].file.text()).toBe('webp-bytes-2');
    expect(restored[1]).toMatchObject({ width: 800, height: 1200, ratio: '2:3', previewUrl: '' });
  });

  it('连续保存与清空并发时以最后一次写入为准，不会让旧参考图复活', async () => {
    let releaseFirstRead!: () => void;
    const slowBytes = new Promise<ArrayBuffer>((resolve) => {
      releaseFirstRead = () => resolve(new TextEncoder().encode('slow-image').buffer);
    });
    const slowFile = new File(['slow-image'], 'slow.png', { type: 'image/png' });
    vi.spyOn(slowFile, 'arrayBuffer').mockReturnValue(slowBytes);

    const firstSave = saveStudioDraftReferenceImages([{
      id: 'slow',
      file: slowFile,
      previewUrl: 'blob:slow'
    }]);
    const clearSave = saveStudioDraftReferenceImages([]);

    releaseFirstRead();
    await Promise.all([firstSave, clearSave]);

    expect(await loadStudioDraftReferenceImages()).toEqual([]);
  });

  it('clearStudioDraft 会同时清空标量设置与参考图记录', async () => {
    saveStudioDraftSettings({
      prompt: '待清空',
      resolution: '1k',
      aspectRatio: '1:1',
      sizeWidth: 1024,
      sizeHeight: 1024,
      hasManualSize: true,
      quality: 'high',
      format: 'png',
      transparent: false,
      moderation: 'low',
      count: 2
    });
    await saveStudioDraftReferenceImages([makeRefImage('a.png', 'abc')]);

    await clearStudioDraft();

    expect(loadStudioDraftSettings()).toBeNull();
    expect(await loadStudioDraftReferenceImages()).toEqual([]);
  });
});
