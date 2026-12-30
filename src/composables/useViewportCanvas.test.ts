import { describe, it, expect } from 'vitest';
import { ref } from 'vue';
import { useViewportCanvas, createDefaultViewportCanvasState } from './useViewportCanvas';

describe('useViewportCanvas (useViewportCanvas.ts)', () => {
  it('should initialize with default 100% scale and 0 rotation', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    expect(canvas.scale.value).toBe(1);
    expect(canvas.translateX.value).toBe(0);
    expect(canvas.translateY.value).toBe(0);
    expect(canvas.rotation.value).toBe(0);
  });

  it('should rotate 90 degrees clockwise and cycle', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    canvas.rotateCw();
    expect(canvas.rotation.value).toBe(90);

    canvas.rotateCw();
    expect(canvas.rotation.value).toBe(180);

    canvas.rotateCw();
    expect(canvas.rotation.value).toBe(270);

    canvas.rotateCw();
    expect(canvas.rotation.value).toBe(0);
  });

  it('should rotate 90 degrees counter-clockwise and cycle', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    canvas.rotateCcw();
    expect(canvas.rotation.value).toBe(270);

    canvas.rotateCcw();
    expect(canvas.rotation.value).toBe(180);

    canvas.rotateCcw();
    expect(canvas.rotation.value).toBe(90);

    canvas.rotateCcw();
    expect(canvas.rotation.value).toBe(0);
  });

  it('should clamp zoom scale between min and max bounds', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef, { minScale: 0.5, maxScale: 5 });

    canvas.zoomTo(0.1, 0, 0);
    expect(canvas.scale.value).toBe(0.5);

    canvas.zoomTo(10, 0, 0);
    expect(canvas.scale.value).toBe(5);
  });

  it('should reset view transform correctly', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    canvas.rotateCw();
    canvas.translateX.value = 50;
    canvas.translateY.value = 100;
    canvas.scale.value = 2;

    canvas.resetTransform();
    expect(canvas.scale.value).toBe(1);
    expect(canvas.translateX.value).toBe(0);
    expect(canvas.translateY.value).toBe(0);
    expect(canvas.rotation.value).toBe(0);
  });

  it('should reset scale based on image center while preserving translation', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    canvas.translateX.value = 120;
    canvas.translateY.value = -80;
    canvas.scale.value = 3.5;

    // resetScale 仅重置缩放比例，保持当前的平移位置不变（以图片中心缩放）
    canvas.resetScale();
    expect(canvas.scale.value).toBe(1);
    expect(canvas.translateX.value).toBe(120);
    expect(canvas.translateY.value).toBe(-80);

    // resetView 重置缩放并归零平移（100% 居中）
    canvas.resetView();
    expect(canvas.scale.value).toBe(1);
    expect(canvas.translateX.value).toBe(0);
    expect(canvas.translateY.value).toBe(0);
  });

  it('should pan the canvas with pointer drag, including touch pointers', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);
    const target = document.createElement('div');

    const down = new PointerEvent('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 100,
      clientY: 80,
      bubbles: true,
      cancelable: true
    });
    Object.defineProperty(down, 'currentTarget', { value: target });

    canvas.handlePointerDown(down);
    expect(canvas.isDragging.value).toBe(true);

    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 140,
        clientY: 50,
        bubbles: true
      })
    );

    expect(canvas.translateX.value).toBe(40);
    expect(canvas.translateY.value).toBe(-30);

    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 140,
        clientY: 50,
        bubbles: true
      })
    );

    expect(canvas.isDragging.value).toBe(false);
  });

  it('state 快照始终反映全部画布维度，且与默认状态工厂一致', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);

    expect(canvas.state.value).toEqual(createDefaultViewportCanvasState());

    canvas.zoomTo(2, 0, 0);
    canvas.rotateCw();
    canvas.translateX.value = 30;
    canvas.isDragging.value = true;

    expect(canvas.state.value).toEqual({
      scale: 2,
      translateX: 30,
      translateY: 0,
      rotation: 90,
      isDragging: true
    });
  });

  it('在画布上触发 pointerdown 并阻止默认行为时，会主动清除外部按钮残留焦点', () => {
    const dummyRef = ref<HTMLElement | null>(null);
    const canvas = useViewportCanvas(dummyRef);
    const panel = document.createElement('div');
    const button = document.createElement('button');
    panel.appendChild(button);
    document.body.appendChild(panel);

    try {
      button.focus();
      expect(document.activeElement).toBe(button);

      const down = new PointerEvent('pointerdown', {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        clientX: 50,
        clientY: 50,
        bubbles: true,
        cancelable: true
      });
      Object.defineProperty(down, 'currentTarget', { value: panel });
      Object.defineProperty(down, 'target', { value: panel });

      canvas.handlePointerDown(down);
      expect(down.defaultPrevented).toBe(true);
      expect(document.activeElement).not.toBe(button);

      window.dispatchEvent(new PointerEvent('pointerup', {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        bubbles: true
      }));

      // 若点击目标位于当前聚焦元素内部，则不应误失焦
      const input = document.createElement('input');
      panel.appendChild(input);
      input.focus();
      const inputDown = new PointerEvent('pointerdown', {
        pointerId: 4,
        pointerType: 'mouse',
        button: 0,
        clientX: 60,
        clientY: 60,
        bubbles: true,
        cancelable: true
      });
      Object.defineProperty(inputDown, 'currentTarget', { value: panel });
      Object.defineProperty(inputDown, 'target', { value: input });

      canvas.handlePointerDown(inputDown);
      expect(document.activeElement).toBe(input);

      window.dispatchEvent(new PointerEvent('pointerup', {
        pointerId: 4,
        pointerType: 'mouse',
        button: 0,
        bubbles: true
      }));
    } finally {
      panel.remove();
    }
  });
});
