import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createApp, effectScope, nextTick } from 'vue';
import { setActivePinia, createPinia } from 'pinia';
import { useImageStudio } from './useImageStudio';
import { defaultTaskScheduler } from '@/core/scheduler/TaskScheduler';
import { useConfigStore } from '@/stores/configStore';
import { useGalleryStore } from '@/stores/galleryStore';
import { useModelStore } from '@/stores/modelStore';
import App from '@/App.vue';
import type { MediaAsset, ArtworkBatch } from '@/types/asset';
import type { GenerationTask, TaskGenerationParams } from '@/types/task';

vi.spyOn(defaultTaskScheduler, 'execute').mockResolvedValue([]);

describe('useImageStudio - reuseItem (统一生图设定复用)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('初始化时 format 默认应为 jpeg，审核 moderation 默认应为 low', () => {
    const studio = useImageStudio();
    expect(studio.format.value).toBe('jpeg');
    expect(studio.moderation.value).toBe('low');
  });

  it('应该正确从 MediaAsset 中恢复生图设定参数，而非实际结果尺寸', async () => {
    const studio = useImageStudio();

    const mockAsset: MediaAsset = {
      id: 1,
      batchId: 'batch-1',
      url: 'blob:http://localhost/test',
      blob: new Blob(['test'], { type: 'image/png' }),
      prompt: '原始用户提示词：赛博朋克猫咪',
      revisedPrompt: '模型扩写提示词：A highly detailed cyberpunk neon cat in Tokyo...',
      model: 'gpt-image-2',
      // 生图设定: 2K, 16:9, auto
      targetResolution: '2k',
      targetRatio: '16:9',
      targetSize: 'auto',
      // 实际结果: 2048x1152, 16:9
      size: '2048×1152',
      ratio: '16:9',
      width: 2048,
      height: 1152,
      quality: 'hd',
      format: 'png',
      transparent: true,
      moderation: 'auto',
      duration: '3.2s',
      timestamp: Date.now(),
      type: 't2i'
    };

    await studio.reuseItem(mockAsset);

    // 1. 提示词必须恢复为用户输入的原始提示词，绝非 revisedPrompt
    expect(studio.prompt.value).toBe('原始用户提示词：赛博朋克猫咪');

    // 2. 尺寸状态必须精准恢复为生图设定的 2K + 16:9 (width/height 保持为 null)
    expect(studio.resolution.value).toBe('2k');
    expect(studio.aspectRatio.value).toBe('16:9');
    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();

    // 3. 画质、透明度、审核与格式
    expect(studio.quality.value).toBe('medium');
    expect(studio.transparent.value).toBe(true);
    expect(studio.moderation.value).toBe('auto');
    expect(studio.format.value).toBe('png');
  });

  it('复用作品优先恢复请求格式而非服务实际返回格式', async () => {
    const studio = useImageStudio();
    const asset: MediaAsset = {
      url: '', blob: new Blob(['pixels'], { type: 'image/png' }), prompt: '格式复用',
      model: 'gpt-image-2', size: '1024x1024', quality: 'medium', format: 'png', targetFormat: 'jpeg',
      transparent: false, duration: '1.0s', timestamp: Date.now(), type: 't2i'
    };
    await studio.reuseItem(asset);
    expect(studio.format.value).toBe('jpeg');

    const batch: ArtworkBatch = { ...asset, id: 'format-batch', assets: [asset] };
    await studio.reuseItem(batch);
    expect(studio.format.value).toBe('jpeg');
  });
  it('应该正确从 GenerationTask 与 TaskGenerationParams 中恢复生图设定', async () => {
    const studio = useImageStudio();

    const mockTask: GenerationTask = {
      id: 'task-123',
      type: 't2i',
      status: 'failed',
      progress: 0,
      currentIndex: 1,
      elapsedSeconds: 0,
      durationFormatted: '0.0s',
      resultAssetIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      params: {
        model: 'gpt-image-2',
        prompt: '测试任务提示词',
        type: 't2i',
        size: 'auto',
        resolution: '4k',
        aspectRatio: '9:16',
        quality: 'medium',
        format: 'jpeg',
        transparent: false,
        count: 2
      }
    };

    await studio.reuseItem(mockTask);

    expect(studio.prompt.value).toBe('测试任务提示词');
    expect(studio.resolution.value).toBe('4k');
    expect(studio.aspectRatio.value).toBe('9:16');
    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();
    expect(studio.quality.value).toBe('medium');
    expect(studio.format.value).toBe('jpeg');
    expect(studio.transparent.value).toBe(false);
    expect(studio.count.value).toBe(2);
  });

  it('复用未注册的生图模型时应切换到该模型', async () => {
    const studio = useImageStudio();
    const { useModelStore } = await import('@/stores/modelStore');
    const modelStore = useModelStore();

    const mockAsset: MediaAsset = {
      id: 1,
      batchId: 'batch-1',
      url: 'blob:http://localhost/test',
      blob: new Blob(['test'], { type: 'image/png' }),
      prompt: 'flare 模型作品',
      model: 'gpt-image-2.5-flare',
      targetResolution: '1k',
      targetRatio: '1:1',
      targetSize: 'auto',
      size: '1024×1024',
      ratio: '1:1',
      width: 1024,
      height: 1024,
      quality: 'high',
      format: 'png',
      transparent: false,
      duration: '2.0s',
      timestamp: Date.now(),
      type: 't2i'
    };

    await studio.reuseItem(mockAsset);

    expect(modelStore.activeModelId).toBe('gpt-image-2.5-flare');
  });

  it('应该正确从 ArtworkBatch 恢复参数并还原张数', async () => {
    const studio = useImageStudio();

    const mockBatch: ArtworkBatch = {
      id: 'batch-999',
      batchId: 'batch-999',
      prompt: '多图批次提示词',
      model: 'gpt-image-2',
      targetResolution: 'auto',
      targetRatio: 'auto',
      targetSize: 'auto',
      size: '1024×1024',
      ratio: '1:1',
      width: 1024,
      height: 1024,
      quality: 'high',
      format: 'webp',
      transparent: false,
      duration: '5.1s',
      timestamp: Date.now(),
      type: 't2i',
      assets: [
        {
          id: 101,
          url: '',
          blob: new Blob(),
          prompt: '多图批次提示词',
          model: 'gpt-image-2',
          size: '1024×1024',
          quality: 'high',
          duration: '5.1s',
          timestamp: Date.now()
        },
        {
          id: 102,
          url: '',
          blob: new Blob(),
          prompt: '多图批次提示词',
          model: 'gpt-image-2',
          size: '1024×1024',
          quality: 'high',
          duration: '5.1s',
          timestamp: Date.now()
        }
      ]
    };

    await studio.reuseItem(mockBatch);

    expect(studio.prompt.value).toBe('多图批次提示词');
    expect(studio.resolution.value).toBe('auto');
    expect(studio.aspectRatio.value).toBe('auto');
    expect(studio.quality.value).toBe('high');
    expect(studio.format.value).toBe('webp');
    expect(studio.count.value).toBe(2);
  });

  it('复用文生图任务时应该清空原有的参考图', async () => {
    const studio = useImageStudio();

    // 预先添加一张参考图
    const dummyFile = new File(['dummy'], 'test.png', { type: 'image/png' });
    studio.addReferenceImages([dummyFile]);
    expect(studio.referenceImages.value.length).toBe(1);

    const t2iParams: TaskGenerationParams = {
      model: 'gpt-image-2',
      prompt: '纯文生图',
      type: 't2i',
      size: 'auto',
      resolution: '1k',
      aspectRatio: '1:1',
      quality: 'medium',
      format: 'png',
      transparent: false,
      count: 1
    };

    await studio.reuseItem(t2iParams);

    // 参考图应当被自动清空，完全还原文生图设定
    expect(studio.referenceImages.value.length).toBe(0);
    expect(studio.prompt.value).toBe('纯文生图');
  });
});

describe('useImageStudio - prompt batches', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.mocked(defaultTaskScheduler.execute).mockClear();
  });

  async function configuredStudio() {
    const { useConfigStore } = await import('@/stores/configStore');
    const configStore = useConfigStore();
    configStore.updateConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test'
    });
    return useImageStudio();
  }

  it('连续两个空行分隔的多段提示词应分别创建任务，数量作为每批张数', async () => {
    const studio = await configuredStudio();
    studio.prompt.value = '一只猫\n\n\n一只狗';
    studio.count.value = 2;

    const tasks = await studio.generate();

    expect(tasks).toHaveLength(2);
    expect(tasks.map((t) => t.params.prompt)).toEqual(['一只猫', '一只狗']);
    expect(tasks.every((t) => t.params.count === 2)).toBe(true);
    expect(defaultTaskScheduler.execute).toHaveBeenCalledTimes(2);
  });

  it('单换行或单个空行的提示词仍作为单个任务', async () => {
    const studio = await configuredStudio();
    studio.prompt.value = '一只猫\n\n站在屋顶';
    studio.count.value = 3;

    const tasks = await studio.generate();

    expect(tasks).toHaveLength(1);
    expect(tasks[0].params.prompt).toBe('一只猫\n\n站在屋顶');
    expect(tasks[0].params.count).toBe(3);
    expect(defaultTaskScheduler.execute).toHaveBeenCalledTimes(1);
  });

  it('三段提示词应创建三个独立任务并共享其余参数', async () => {
    const studio = await configuredStudio();
    studio.prompt.value = '日出\n\n\n海边\n\n\n城市夜景';
    studio.count.value = 1;
    studio.quality.value = 'high';

    const tasks = await studio.generate();

    expect(tasks).toHaveLength(3);
    expect(tasks.map((t) => t.params.prompt)).toEqual(['日出', '海边', '城市夜景']);
    expect(tasks.every((t) => t.params.quality === 'high')).toBe(true);
    expect(tasks.every((t) => t.params.count === 1)).toBe(true);
  });
});

describe('useImageStudio - clearPromptOnGenerate', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  it('默认不清空输入框，当开启设置项后生成时清空输入框', async () => {
    const { useConfigStore } = await import('@/stores/configStore');
    const configStore = useConfigStore();
    configStore.updateConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test'
    });

    const studio = useImageStudio();

    // 1. 默认情况下：clearPromptOnGenerate 为 false，生成后提示词应当保留
    expect(configStore.clearPromptOnGenerate).toBe(false);
    studio.prompt.value = '赛博朋克霓虹猫咪';
    await studio.generate();
    expect(studio.prompt.value).toBe('赛博朋克霓虹猫咪');

    // 2. 开启 clearPromptOnGenerate 开关：生成后应当自动清空提示词
    configStore.updateGeneralConfig({ clearPromptOnGenerate: true });
    expect(configStore.clearPromptOnGenerate).toBe(true);

    studio.prompt.value = '下一只赛博猫咪';
    await studio.generate();
    expect(studio.prompt.value).toBe('');
  });
});

describe('useImageStudio - reference aspect ratio option', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  it('没有上传参考图时选择同参考图，效果与 auto 保持一致', () => {
    const studio = useImageStudio();
    studio.resolution.value = '1k';
    studio.aspectRatio.value = 'reference';

    expect(studio.aspectRatio.value).toBe('reference');
    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();
  });

  it('已上传参考图且具备比例时，选择同参考图会按参考图比例计算尺寸', async () => {
    const studio = useImageStudio();
    studio.resolution.value = '1k';

    // 模拟添加一张 16:9 的参考图
    const dummyFile = new File(['dummy'], 'ref.png', { type: 'image/png' });
    studio.addReferenceImages([dummyFile]);
    expect(studio.referenceImages.value.length).toBe(1);

    // 人工赋予解析出的比例
    studio.referenceImages.value[0].ratio = '16:9';

    studio.aspectRatio.value = 'reference';
    expect(studio.aspectRatio.value).toBe('reference');
    expect(studio.sizeWidth.value).toBe(1024);
    expect(studio.sizeHeight.value).toBe(576);

    // 移除参考图后，自动重置尺寸锁定
    studio.clearReferenceImages();
    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();
  });

  it('多张参考图时同参考图严格采用第一张参考图的比例，删除首张后切换至新的第一张', async () => {
    const studio = useImageStudio();
    studio.resolution.value = '1k';

    const file1 = new File(['dummy1'], 'ref1.png', { type: 'image/png' });
    const file2 = new File(['dummy2'], 'ref2.png', { type: 'image/png' });
    studio.addReferenceImages([file1, file2]);
    expect(studio.referenceImages.value.length).toBe(2);

    // 第一张 16:9，第二张 4:3
    studio.referenceImages.value[0].ratio = '16:9';
    studio.referenceImages.value[1].ratio = '4:3';

    studio.aspectRatio.value = 'reference';
    // 必须与第一张 16:9 相同 (1024x576)
    expect(studio.sizeWidth.value).toBe(1024);
    expect(studio.sizeHeight.value).toBe(576);

    // 删除第一张参考图
    studio.removeReferenceImage(studio.referenceImages.value[0].id);
    expect(studio.referenceImages.value.length).toBe(1);

    // 现在第二张晋升为第一张 (4:3)，尺寸应自动同步为 1024x768
    expect(studio.sizeWidth.value).toBe(1024);
    expect(studio.sizeHeight.value).toBe(768);
  });

  it('未设置尺寸时，点开尺寸(materialize)或直接生成，均自动使用满足分辨率上限的最大尺寸', async () => {
    const { useConfigStore } = await import('@/stores/configStore');
    const configStore = useConfigStore();
    configStore.updateConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test'
    });

    const studio = useImageStudio();
    studio.resolution.value = '2k';
    studio.aspectRatio.value = 'reference';
    studio.setSizeAuto(); // 确保此时未设置尺寸 (auto)

    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();

    // 上传 1920x1080 (16:9) 参考图
    const refFile = new File(['dummy'], 'ref.png', { type: 'image/png' });
    studio.addReferenceImages([refFile]);
    studio.referenceImages.value[0].width = 1920;
    studio.referenceImages.value[0].height = 1080;
    studio.referenceImages.value[0].ratio = '16:9';

    // 重新置为 auto 状态以模拟未设置尺寸直接点击生成的场景
    studio.setSizeAuto();
    expect(studio.sizeWidth.value).toBeNull();
    expect(studio.sizeHeight.value).toBeNull();

    // 1. 测试直接生成: 自动使用 2K 上限下的最大尺寸 2048x1152
    studio.prompt.value = '测试画面描述';
    const tasks = await studio.generate();
    expect(tasks.length).toBe(1);
    expect(tasks[0].params.size).toBe('2048x1152');
    expect(tasks[0].params.resolution).toBe('2k');

    // 2. 测试点开尺寸 (materializeImageSize): 自动填充 2048 与 1152
    await studio.materializeImageSize();
    expect(studio.sizeWidth.value).toBe(2048);
    expect(studio.sizeHeight.value).toBe(1152);
  });
});

describe('useImageStudio - 参考图资源与错误反馈', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    useConfigStore().updateConfig({ baseUrl: 'https://api.example.com', apiKey: 'test-key' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createReferenceAsset(referenceImages: string[]): MediaAsset {
    return {
      id: 1,
      url: 'https://images.example.com/result.png',
      blob: new Blob(['image'], { type: 'image/png' }),
      prompt: '复用的提示词',
      model: 'gpt-image-2',
      size: '1024x1024',
      quality: 'medium',
      duration: '1.0s',
      timestamp: Date.now(),
      referenceImages
    };
  }

  it('生成任务在首张尺寸补齐后克隆参考图元数据，避免与输入区共享对象', async () => {
    const studio = useImageStudio();
    const file = new File(['image'], 'reference.png', { type: 'image/png' });
    studio.addReferenceImages([file]);
    studio.prompt.value = '参考图创作';
    const [task] = await studio.generate();
    const snapshot = task.params.referenceImages?.[0];

    expect(snapshot).not.toBe(studio.referenceImages.value[0]);
    expect(snapshot?.file).toBe(file);
    expect(snapshot?.width).toBe(1024);
    expect(snapshot?.height).toBe(1024);
    expect(snapshot?.ratio).toBe('1:1');
    studio.referenceImages.value[0].ratio = '16:9';
    expect(snapshot?.ratio).toBe('1:1');
    studio.clearReferenceImages();
  });

  it('从输入区移除参考图后，复用任务依据 File 重建可用预览地址', async () => {
    const studio = useImageStudio();
    const file = new File(['image'], 'reference.png', { type: 'image/png' });
    studio.addReferenceImages([file]);
    studio.prompt.value = '参考图创作';
    const [task] = await studio.generate();
    const snapshot = task.params.referenceImages?.[0];
    const oldUrl = snapshot?.previewUrl;
    studio.removeReferenceImage(studio.referenceImages.value[0].id);

    await studio.reuseItem(task);

    expect(studio.referenceImages.value).toHaveLength(1);
    expect(studio.referenceImages.value[0].file).toBe(file);
    expect(studio.referenceImages.value[0].previewUrl).not.toBe(oldUrl);
    expect(studio.referenceImages.value[0]).not.toBe(snapshot);
    studio.clearReferenceImages();
  });

  it('连续复用同一任务时每次创建独立预览并释放旧输入区地址', async () => {
    const studio = useImageStudio();
    studio.addReferenceImages([new File(['image'], 'reference.png', { type: 'image/png' })]);
    studio.prompt.value = '参考图创作';
    const [task] = await studio.generate();
    const originalUrl = studio.referenceImages.value[0].previewUrl;
    const revoke = vi.spyOn(URL, 'revokeObjectURL');

    try {
      await studio.reuseItem(task);
      const firstUrl = studio.referenceImages.value[0].previewUrl;
      await studio.reuseItem(task);
      const secondUrl = studio.referenceImages.value[0].previewUrl;

      expect(new Set([originalUrl, firstUrl, secondUrl]).size).toBe(3);
      expect(revoke).toHaveBeenCalledWith(originalUrl);
      expect(revoke).toHaveBeenCalledWith(firstUrl);
      expect(revoke).not.toHaveBeenCalledWith(secondUrl);
      studio.clearReferenceImages();
      expect(revoke).toHaveBeenCalledWith(secondUrl);
    } finally {
      revoke.mockRestore();
    }
  });

  it('工作台作用域销毁时释放输入区持有的预览地址', () => {
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    studio.addReferenceImages([new File(['image'], 'reference.png', { type: 'image/png' })]);
    const url = studio.referenceImages.value[0].previewUrl;
    const revoke = vi.spyOn(URL, 'revokeObjectURL');

    try {
      scope.stop();
      expect(revoke).toHaveBeenCalledWith(url);
    } finally {
      revoke.mockRestore();
    }
  });

  it('参考图请求失败时向调用方抛出 HTTP 状态且不加入输入区', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 })));
    const studio = useImageStudio();

    await expect(studio.useImageAsReference('https://images.example.com/ref.png')).rejects.toThrow('HTTP 503');
    expect(studio.referenceImages.value).toHaveLength(0);
  });

  it('参考图网络失败时给出可理解的读取失败信息', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const studio = useImageStudio();

    await expect(studio.useImageAsReference('https://images.example.com/ref.png')).rejects.toThrow('无法读取参考图');
    expect(studio.referenceImages.value).toHaveLength(0);
  });

  it('图片响应体读取失败时给出中文错误，不加入参考图', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: vi.fn().mockRejectedValue(new TypeError('terminated'))
    }));
    const studio = useImageStudio();

    await expect(studio.useImageAsReference('https://images.example.com/ref.png')).rejects.toThrow('图片内容读取失败');
    expect(studio.referenceImages.value).toHaveLength(0);
  });

  it('作用域销毁后才完成的参考图读取会释放预览而非写回已关闭工作台', async () => {
    let resolveResponse!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    })));
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    const pending = studio.useImageAsReference('https://images.example.com/ref.png');
    scope.stop();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');

    try {
      resolveResponse(new Response(new Blob(['image'], { type: 'image/png' })));
      await expect(pending).rejects.toThrow('工作台已关闭');
      expect(studio.referenceImages.value).toHaveLength(0);
      expect(revoke).toHaveBeenCalledOnce();
    } finally {
      revoke.mockRestore();
    }
  });

  it.each([
    new Blob(['not an image'], { type: 'application/json' }),
    new Blob([], { type: 'image/png' })
  ])('非图片响应和空图片不能作为参考图加入', async (blob) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(blob)));
    const studio = useImageStudio();

    await expect(studio.useImageAsReference('https://images.example.com/ref.png')).rejects.toThrow('不是有效的图片');
    expect(studio.referenceImages.value).toHaveLength(0);
  });

  it('声明为图片但无法解码时抛错并释放临时预览地址', async () => {
    class InvalidImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', InvalidImage);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['broken'], { type: 'image/png' }))));
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const studio = useImageStudio();

    try {
      await expect(studio.useImageAsReference('https://images.example.com/ref.png')).rejects.toThrow('无法解码');
      expect(studio.referenceImages.value).toHaveLength(0);
      expect(revoke).toHaveBeenCalledOnce();
    } finally {
      revoke.mockRestore();
    }
  });

  it('成功读取参考图后加入已解析尺寸的独立预览', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['image'], { type: 'image/png' }))));
    const studio = useImageStudio();

    await studio.useImageAsReference('https://images.example.com/ref.png');

    expect(studio.referenceImages.value).toHaveLength(1);
    expect(studio.referenceImages.value[0].width).toBe(1024);
    expect(studio.referenceImages.value[0].ratio).toBe('1:1');
    studio.clearReferenceImages();
  });

  it('复用作品恢复参考图失败时保留原输入并释放已准备的预览', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(new Blob(['image'], { type: 'image/png' })))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 })));
    const studio = useImageStudio();
    studio.prompt.value = '原输入';
    studio.addReferenceImages([new File(['original'], 'original.png', { type: 'image/png' })]);
    const originalUrl = studio.referenceImages.value[0].previewUrl;
    const revoke = vi.spyOn(URL, 'revokeObjectURL');

    try {
      await expect(studio.reuseItem(createReferenceAsset([
        'https://images.example.com/first.png',
        'https://images.example.com/second.png'
      ]))).rejects.toThrow('HTTP 503');
      expect(studio.prompt.value).toBe('原输入');
      expect(studio.referenceImages.value[0].previewUrl).toBe(originalUrl);
      expect(revoke).toHaveBeenCalledOnce();
      expect(revoke).not.toHaveBeenCalledWith(originalUrl);
      studio.clearReferenceImages();
    } finally {
      revoke.mockRestore();
    }
  });

  it('复用作品可恢复本地 Data URL 参考图，并释放旧输入区预览', async () => {
    const studio = useImageStudio();
    studio.addReferenceImages([new File(['original'], 'original.png', { type: 'image/png' })]);
    const originalUrl = studio.referenceImages.value[0].previewUrl;

    await studio.reuseItem(createReferenceAsset(['data:image/png;base64,aW1hZ2U=']));

    expect(studio.prompt.value).toBe('复用的提示词');
    expect(studio.referenceImages.value).toHaveLength(1);
    expect(studio.referenceImages.value[0].previewUrl).not.toBe(originalUrl);
    expect(studio.referenceImages.value[0].file.type).toBe('image/png');
    studio.clearReferenceImages();
  });
});

describe('App - 参考图操作反馈', () => {
  let pinia: ReturnType<typeof createPinia>;
  let app: ReturnType<typeof createApp> | null;
  let container: HTMLDivElement;
  let loadGallery: ReturnType<typeof vi.spyOn>;
  let refreshModels: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
    app = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    const galleryStore = useGalleryStore();
    loadGallery = vi.spyOn(galleryStore, 'loadGallery').mockResolvedValue();
    refreshModels = vi.spyOn(useModelStore(), 'refreshAvailableModels').mockResolvedValue();
    galleryStore.items = [{
      id: 1,
      url: 'https://images.example.com/result.png',
      blob: new Blob(['image'], { type: 'image/png' }),
      prompt: '测试作品',
      model: 'gpt-image-2',
      size: '1024x1024',
      quality: 'medium',
      duration: '1.0s',
      timestamp: Date.now()
    }];
  });

  afterEach(() => {
    app?.unmount();
    container.remove();
    loadGallery.mockRestore();
    refreshModels.mockRestore();
    vi.unstubAllGlobals();
  });

  it('未配置时发起生成直接打开设置，并保留已经输入的描述', async () => {
    app = createApp(App);
    app.use(pinia);
    app.mount(container);
    await nextTick();
    const textarea = container.querySelector('textarea')!;
    textarea.value = '准备生成的画面';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    (container.querySelector('.btn-send') as HTMLButtonElement).click();
    await nextTick();

    expect(container.querySelector('#settings-title')?.textContent).toBe('设置');
    expect(container.textContent).not.toContain('未配置生图 API Key');
    expect(textarea.value).toBe('准备生成的画面');
  });
  it('复用作品的参考图恢复失败时只提示错误，不提示复用成功', async () => {
    useGalleryStore().items[0].referenceImages = ['https://images.example.com/reference.png'];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 })));
    app = createApp(App);
    app.use(pinia);
    app.mount(container);
    await nextTick();
    const button = container.querySelector('[data-tip="复用提示词与参数"]') as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => {
      expect(container.querySelector('.toast.error')?.textContent).toContain('HTTP 503');
      expect(container.textContent).not.toContain('已复用提示词与全部参数设置');
    });
  });

  it.each([503, 200])('以作品为参考图时按 HTTP %s 结果展示错误或成功反馈', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['image'], { type: 'image/png' }), { status })));
    app = createApp(App);
    app.use(pinia);
    app.mount(container);
    await nextTick();
    const button = container.querySelector('[data-tip="作为参考图"]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    button.click();
    await vi.waitFor(() => {
      if (status === 503) {
        expect(container.querySelector('.toast.error')?.textContent).toContain('HTTP 503');
        expect(container.textContent).not.toContain('已将该作品添加到参考图列表末尾');
      } else {
        expect(container.querySelector('.toast.info')?.textContent).toContain('已将该作品添加到参考图列表末尾');
        expect(container.querySelector('.toast.error')).toBeNull();
      }
    }, { timeout: 3000 });
  });

  it('点击作品的作为参考图时仅将其追加到当前参考图列表末尾，不恢复作品原参考图或覆盖当前提示词', async () => {
    useGalleryStore().items[0].referenceImages = ['https://images.example.com/old-ref.png'];
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Blob(['result-image'], { type: 'image/png' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    app = createApp(App);
    app.use(pinia);
    app.mount(container);
    await nextTick();

    const textarea = container.querySelector('textarea')!;
    textarea.value = '当前编辑中的提示词';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const existingFile = new File(['existing'], 'existing.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [existingFile], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    await nextTick();
    expect(container.querySelectorAll('.ref-thumbnail')).toHaveLength(1);
    const firstRefSrc = (container.querySelector('.ref-thumbnail img') as HTMLImageElement).src;

    const button = container.querySelector('[data-tip="作为参考图"]') as HTMLButtonElement;
    button.click();

    await vi.waitFor(() => {
      expect(container.querySelector('.toast.info')?.textContent).toContain('已将该作品添加到参考图列表末尾');
      expect(container.querySelectorAll('.ref-thumbnail')).toHaveLength(2);
    }, { timeout: 3000 });

    expect(textarea.value).toBe('当前编辑中的提示词');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://images.example.com/result.png');
    const thumbs = container.querySelectorAll('.ref-thumbnail img');
    expect((thumbs[0] as HTMLImageElement).src).toBe(firstRefSrc);
    expect((thumbs[1] as HTMLImageElement).src).not.toBe(firstRefSrc);
  });
});


describe('生图参数按模型能力同步', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('在 2.6、旧模型和未知模型间切换，兼容选择保留、无效值归一化', () => {
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    const models = useModelStore();
    studio.quality.value = 'max';
    studio.format.value = 'svg';
    models.setActiveModel('gpt-image-2');
    expect(studio.quality.value).toBe('medium');
    expect(studio.format.value).toBe('jpeg');
    models.setActiveModel('gpt-image-2.6-sunburst');
    expect(models.activeModel.formatOptions.some((option) => option.value === 'svg')).toBe(true);
    studio.quality.value = 'low';
    studio.format.value = 'webp';
    models.setActiveModel('custom-image-model');
    expect(studio.quality.value).toBe('low');
    expect(studio.format.value).toBe('webp');
    scope.stop();
  });

  it('模型覆盖的数量与透明格式约束生效', () => {
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    const models = useModelStore();
    models.registerModel({ ...models.getModelProfile('limited-image'), maxBatchCount: 2, transparentFormats: ['webp'] });
    studio.count.value = 4;
    models.setActiveModel('limited-image');
    studio.transparent.value = true;
    expect(studio.count.value).toBe(2);
    expect(studio.format.value).toBe('webp');
    scope.stop();
  });

  it('添加参考图自动排除 SVG，GIF 保持有效', () => {
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    studio.format.value = 'svg';
    studio.referenceImages.value.push({ id: 'ref', file: new File(['test'], 'ref.png', { type: 'image/png' }), previewUrl: 'blob:ref', width: 1024, height: 1024, ratio: '1:1' });
    expect(studio.format.value).toBe('jpeg');
    studio.format.value = 'gif';
    expect(studio.format.value).toBe('gif');
    scope.stop();
  });

  it('生成只携带格式适用的参数，复用保留动画设置', async () => {
    const execute = vi.spyOn(defaultTaskScheduler, 'execute').mockResolvedValue([]);
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    useConfigStore().updateConfig({ baseUrl: 'https://example.com', apiKey: 'test-key' });
    studio.prompt.value = 'animated logo';
    studio.format.value = 'gif';
    studio.frameCount.value = 12;
    studio.frameDurationMs.value = 303;
    const [gifTask] = await studio.generate();
    expect(gifTask.params).toMatchObject({ format: 'gif', frameCount: 12, frameDurationMs: 300, complexity: 'high' });
    expect(gifTask.params.outputCompression).toBeUndefined();
    expect(execute.mock.calls[0][2].id).toBe(gifTask.params.model);
    studio.format.value = 'jpeg';
    studio.outputCompression.value = 0;
    const [jpegTask] = await studio.generate();
    expect(jpegTask.params.outputCompression).toBe(0);
    expect(jpegTask.params.frameCount).toBeUndefined();
    expect(jpegTask.params.frameDurationMs).toBeUndefined();
    await studio.reuseItem(gifTask);
    expect(studio.frameCount.value).toBe(12);
    expect(studio.frameDurationMs.value).toBe(300);
    scope.stop();
  });

  it('生成按实际生效的分辨率与格式派生复杂度，旧模型不携带该参数', async () => {
    vi.spyOn(defaultTaskScheduler, 'execute').mockResolvedValue([]);
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    useConfigStore().updateConfig({ baseUrl: 'https://example.com', apiKey: 'test-key' });
    const models = useModelStore();
    models.setActiveModel('gpt-image-2.6-flare');
    studio.prompt.value = 'complexity test';
    studio.resolution.value = '1k';
    studio.format.value = 'png';
    expect((await studio.generate())[0].params.complexity).toBe('medium');
    studio.resolution.value = '2k';
    expect((await studio.generate())[0].params.complexity).toBe('high');
    studio.resolution.value = '4k';
    expect((await studio.generate())[0].params.complexity).toBe('high');
    studio.resolution.value = '1k';
    studio.format.value = 'svg';
    expect((await studio.generate())[0].params.complexity).toBe('high');
    models.setActiveModel('gpt-image-2');
    expect((await studio.generate())[0].params.complexity).toBeUndefined();
    scope.stop();
  });

  it('2.5 的自动推导 4K 尺寸按模型像素约束适配，手填无效尺寸明确拒绝', async () => {
    vi.spyOn(defaultTaskScheduler, 'execute').mockResolvedValue([]);
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    useConfigStore().updateConfig({ baseUrl: 'https://example.com', apiKey: 'test-key' });
    useModelStore().setActiveModel('gpt-image-2.5-flare');
    studio.prompt.value = '4k test';
    studio.resolution.value = '4k';
    studio.aspectRatio.value = '16:9';
    const [task] = await studio.generate();
    expect(task.params.size).toBe('3840x2160');
    studio.sizeWidth.value = 4000;
    studio.sizeHeight.value = 2200;
    await expect(studio.generate()).rejects.toThrow('16 的倍数');
    scope.stop();
  });

  it('重试历史任务使用任务自己的模型画像，不使用当前选择', () => {
    const execute = vi.spyOn(defaultTaskScheduler, 'execute').mockResolvedValue([]);
    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    const task = defaultTaskScheduler.createTask({ model: 'gpt-image-2.6-flare', prompt: 'gif', type: 't2i', size: 'auto', quality: 'max', format: 'gif', transparent: false, count: 1 });
    useModelStore().setActiveModel('gpt-image-2');
    studio.retryTask(task);
    expect(execute.mock.calls[0][2].id).toBe('gpt-image-2.6-flare');
    scope.stop();
  });

  it('连续批量生成中任意中间任务提前完成时，GalleryGrid 卡片位置保持不变', async () => {
    const GalleryGrid = (await import('@/components/gallery/GalleryGrid.vue')).default;
    const { useTaskStore } = await import('@/stores/taskStore');

    const pinia = createPinia();
    setActivePinia(pinia);
    const galleryStore = useGalleryStore();
    const taskStore = useTaskStore();
    useConfigStore().updateConfig({ baseUrl: 'https://example.com', apiKey: 'test-key' });

    galleryStore.items = [{
      id: 1,
      url: 'blob:old-1',
      blob: new Blob(['old'], { type: 'image/png' }),
      prompt: '已有图片',
      model: 'gpt-image-2',
      size: '1024x1024',
      quality: 'medium',
      duration: '1.0s',
      timestamp: 100
    }];

    const deferreds = new Map<string, {
      task: GenerationTask;
      callbacks: Parameters<typeof defaultTaskScheduler.execute>[3];
      resolve: (assets: MediaAsset[]) => void;
    }>();

    const executeSpy = vi.spyOn(defaultTaskScheduler, 'execute').mockImplementation(
      (task, _config, _profile, callbacks) => {
        callbacks?.onStatusChange?.({ ...task, status: 'processing' });
        return new Promise<MediaAsset[]>((resolve) => {
          deferreds.set(task.params.prompt, { task, callbacks, resolve });
        });
      }
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp(GalleryGrid);
    app.use(pinia);
    app.mount(container);

    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;

    try {
      studio.prompt.value = '提示词A\n\n\n提示词B\n\n\n提示词C';
      await studio.generate();
      await nextTick();

      const readPrompts = () =>
        Array.from(container.querySelectorAll('.cards-grid .card-prompt')).map((el) => el.textContent?.trim());

      expect(readPrompts()).toEqual(['提示词C', '提示词B', '提示词A', '已有图片']);

      const completeByPrompt = async (promptText: string, assetId: number) => {
        const entry = deferreds.get(promptText)!;
        const asset: MediaAsset = {
          id: assetId,
          batchId: entry.task.id,
          url: `blob:${promptText}`,
          blob: new Blob([promptText], { type: 'image/png' }),
          prompt: promptText,
          model: entry.task.params.model,
          size: '1024x1024',
          quality: 'medium',
          duration: '1.0s',
          timestamp: entry.task.createdAt
        };
        entry.callbacks?.onImageComplete?.(entry.task, [asset]);
        entry.task.status = 'succeeded';
        entry.callbacks?.onStatusChange?.(entry.task);
        entry.callbacks?.onSuccess?.(entry.task, [asset]);
        entry.resolve([asset]);
        await nextTick();
      };

      // 中间的 提示词B 提前完成
      await completeByPrompt('提示词B', 20);
      expect(readPrompts()).toEqual(['提示词C', '提示词B', '提示词A', '已有图片']);
      expect(taskStore.activeTasks.map((t) => t.params.prompt)).toEqual(['提示词C', '提示词A']);

      // 提示词A 第二个完成
      await completeByPrompt('提示词A', 21);
      expect(readPrompts()).toEqual(['提示词C', '提示词B', '提示词A', '已有图片']);

      // 提示词C 最后完成
      await completeByPrompt('提示词C', 22);
      expect(readPrompts()).toEqual(['提示词C', '提示词B', '提示词A', '已有图片']);
    } finally {
      scope.stop();
      app.unmount();
      container.remove();
      executeSpy.mockRestore();
    }
  });
});

describe('useImageStudio - 自动保存与重开恢复草稿', () => {
  beforeEach(async () => {
    const { clearStudioDraft } = await import('@/core/storage/studioDraft');
    localStorage.clear();
    await clearStudioDraft();
    setActivePinia(createPinia());
  });

  afterEach(async () => {
    const { clearStudioDraft } = await import('@/core/storage/studioDraft');
    localStorage.clear();
    await clearStudioDraft();
    vi.restoreAllMocks();
  });

  it('退出销毁作用域后再重新创建工作台，可自动恢复提示词、尺寸、其他参数与参考图', async () => {
    const { loadStudioDraftReferenceImages } = await import('@/core/storage/studioDraft');

    const firstScope = effectScope();
    const firstStudio = firstScope.run(() => useImageStudio())!;
    useModelStore().setActiveModel('gpt-image-2.6-sunburst');

    const refFile = new File(['ref-binary-data'], 'lighthouse.png', {
      type: 'image/png',
      lastModified: 1730000000000
    });
    firstStudio.addReferenceImages([refFile]);
    await vi.waitFor(async () => {
      const saved = await loadStudioDraftReferenceImages();
      expect(saved).toHaveLength(1);
      expect(saved[0].width).toBe(1024);
      expect(saved[0].height).toBe(1024);
      expect(saved[0].ratio).toBe('1:1');
    });

    firstStudio.prompt.value = '黄昏海边灯塔与纸船';
    firstStudio.resolution.value = '2k';
    firstStudio.aspectRatio.value = 'reference';
    // 同参考图比例为 1:1，手改宽度为 1600 后锁定为 1600x1600（区别于 2K 自动推导的 2048x2048）
    firstStudio.sizeWidth.value = 1600;
    firstStudio.quality.value = 'high';
    firstStudio.format.value = 'gif';
    firstStudio.frameCount.value = 16;
    firstStudio.frameDurationMs.value = 200;
    firstStudio.transparent.value = false;
    firstStudio.moderation.value = 'auto';
    firstStudio.count.value = 3;

    // 模拟退出页面：销毁作用域（只释放预览 URL，不得清空持久化草稿）
    firstScope.stop();

    // 模拟重新打开应用：重建 Pinia 与工作台
    setActivePinia(createPinia());
    const secondScope = effectScope();
    const secondStudio = secondScope.run(() => useImageStudio())!;

    expect(useModelStore().activeModelId).toBe('gpt-image-2.6-sunburst');
    expect(secondStudio.prompt.value).toBe('黄昏海边灯塔与纸船');
    expect(secondStudio.resolution.value).toBe('2k');
    expect(secondStudio.aspectRatio.value).toBe('reference');
    expect(secondStudio.sizeWidth.value).toBe(1600);
    expect(secondStudio.sizeHeight.value).toBe(1600);
    expect(secondStudio.quality.value).toBe('high');
    expect(secondStudio.format.value).toBe('gif');
    expect(secondStudio.frameCount.value).toBe(16);
    expect(secondStudio.frameDurationMs.value).toBe(200);
    expect(secondStudio.transparent.value).toBe(false);
    expect(secondStudio.moderation.value).toBe('auto');
    expect(secondStudio.count.value).toBe(3);

    await secondStudio.restoreReferenceImages();
    await nextTick();

    expect(secondStudio.referenceImages.value).toHaveLength(1);
    expect(secondStudio.referenceImages.value[0].file.name).toBe('lighthouse.png');
    expect(await secondStudio.referenceImages.value[0].file.text()).toBe('ref-binary-data');
    expect(secondStudio.referenceImages.value[0].previewUrl.startsWith('blob:')).toBe(true);
    // 恢复同参考图时不得覆盖已保存的手动宽高 1600x1600
    expect(secondStudio.sizeWidth.value).toBe(1600);
    expect(secondStudio.sizeHeight.value).toBe(1600);

    // 非锁定自由宽高、透明背景与输出压缩同样应在重开后保留
    secondStudio.aspectRatio.value = 'auto';
    secondStudio.sizeWidth.value = 1800;
    secondStudio.sizeHeight.value = 1000;
    secondStudio.transparent.value = true;
    secondStudio.format.value = 'webp';
    secondStudio.outputCompression.value = 82;
    secondScope.stop();

    setActivePinia(createPinia());
    const thirdScope = effectScope();
    const thirdStudio = thirdScope.run(() => useImageStudio())!;
    expect(thirdStudio.aspectRatio.value).toBe('auto');
    expect(thirdStudio.sizeWidth.value).toBe(1800);
    expect(thirdStudio.sizeHeight.value).toBe(1000);
    expect(thirdStudio.transparent.value).toBe(true);
    expect(thirdStudio.format.value).toBe('webp');
    expect(thirdStudio.outputCompression.value).toBe(82);
    thirdScope.stop();
  });

  it('已保存为自动尺寸(null)且同参考图时，异步恢复参考图不会擅自填出具体宽高', async () => {
    const { saveStudioDraftReferenceImages } = await import('@/core/storage/studioDraft');
    const firstScope = effectScope();
    const firstStudio = firstScope.run(() => useImageStudio())!;
    firstStudio.resolution.value = '2k';
    firstStudio.aspectRatio.value = 'reference';
    firstStudio.setSizeAuto();

    await saveStudioDraftReferenceImages([{
      id: 'saved-ref',
      file: new File(['auto-ref'], 'auto.png', { type: 'image/png' }),
      previewUrl: '',
      width: 1920,
      height: 1080,
      ratio: '16:9'
    }]);
    firstScope.stop();

    setActivePinia(createPinia());
    const secondScope = effectScope();
    const secondStudio = secondScope.run(() => useImageStudio())!;
    await secondStudio.restoreReferenceImages();
    await nextTick();

    expect(secondStudio.resolution.value).toBe('2k');
    expect(secondStudio.aspectRatio.value).toBe('reference');
    expect(secondStudio.sizeWidth.value).toBeNull();
    expect(secondStudio.sizeHeight.value).toBeNull();
    expect(secondStudio.referenceImages.value).toHaveLength(1);

    secondScope.stop();
  });

  it('参考图异步恢复完成前若用户已手动添加新图，旧草稿不得覆盖当前列表', async () => {
    const draftModule = await import('@/core/storage/studioDraft');
    let resolveLoad!: (items: Awaited<ReturnType<typeof draftModule.loadStudioDraftReferenceImages>>) => void;
    vi.spyOn(draftModule, 'loadStudioDraftReferenceImages').mockImplementation(
      () => new Promise((resolve) => { resolveLoad = resolve; })
    );

    const scope = effectScope();
    const studio = scope.run(() => useImageStudio())!;
    const pendingRestore = studio.restoreReferenceImages();

    const userFile = new File(['user-new'], 'new.png', { type: 'image/png' });
    studio.addReferenceImages([userFile]);

    resolveLoad([{
      id: 'old',
      file: new File(['old-draft'], 'old.png', { type: 'image/png' }),
      previewUrl: '',
      width: 512,
      height: 512,
      ratio: '1:1'
    }]);
    await pendingRestore;

    expect(studio.referenceImages.value).toHaveLength(1);
    expect(studio.referenceImages.value[0].file.name).toBe('new.png');
    scope.stop();
  });

  it('App 重挂载时会自动恢复上次提示词与参考图缩略图', async () => {
    const { saveStudioDraftReferenceImages, saveStudioDraftSettings } = await import('@/core/storage/studioDraft');
    saveStudioDraftSettings({
      prompt: '重开自动恢复提示词',
      resolution: '1k',
      aspectRatio: '16:9',
      sizeWidth: 1024,
      sizeHeight: 576,
      hasManualSize: false,
      quality: 'high',
      format: 'png',
      transparent: false,
      moderation: 'low',
      count: 2
    });
    await saveStudioDraftReferenceImages([{
      id: 'app-ref',
      file: new File(['app-bytes'], 'app-ref.png', { type: 'image/png' }),
      previewUrl: '',
      width: 1024,
      height: 576,
      ratio: '16:9'
    }]);

    const pinia = createPinia();
    setActivePinia(pinia);
    vi.spyOn(useGalleryStore(), 'loadGallery').mockResolvedValue();
    vi.spyOn(useModelStore(), 'refreshAvailableModels').mockResolvedValue();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp(App);
    app.use(pinia);
    app.mount(container);

    try {
      await nextTick();
      expect(container.querySelector('textarea')?.value).toBe('重开自动恢复提示词');
      await vi.waitFor(() => {
        expect(container.querySelectorAll('.ref-thumbnail')).toHaveLength(1);
      });
    } finally {
      app.unmount();
      container.remove();
    }
  });
});
