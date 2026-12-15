import type { WebGPURenderer } from 'three/webgpu';

/**
 * Render pipelines the loading compile creates, from the start of the scene
 * compile to the Enter sheet. Measured on every preset (342 to 343): a change
 * that adds or removes materials moves it, and the plate then reaches 99%
 * early or jumps at the end, so re-measure when the park changes much.
 */
export const EXPECTED_COMPILE_PIPELINES = 342;

/**
 * Share of the compile's time spent once a share of its pipelines is done
 * (0, 10, ... 100% of pipelines). The costly shaders sit in the middle and a
 * run of cheap ones ends it, so counting pipelines alone races ahead early
 * and jumps at the end. Measured on an Intel Iris Xe (runs agree within
 * 0.005) and confirmed on an RTX 3060, whose time-left readings stayed within
 * a few seconds of the truth; the last 2% is the shadow warmup after the
 * final pipeline.
 */
const TIME_AT_PIPELINE_SHARE = [
  0, 0.075, 0.146, 0.212, 0.308, 0.425, 0.577, 0.772, 0.806, 0.875, 0.978,
];

interface PipelineDevice {
  createRenderPipeline(descriptor: unknown): unknown;
  createRenderPipelineAsync(descriptor: unknown): Promise<unknown>;
}

/**
 * Shader compilation progress for the loading plate, counted at the WebGPU
 * device: an asynchronous pipeline counts when the browser has finished it,
 * a synchronous one when it is created. Progress is reported as expected
 * share of the compile's time, so the plate advances steadily and the time
 * left counts down.
 */
export class CompileProgress {
  private count = 0;
  private startCount = 0;
  private startTime = 0;

  constructor(renderer: WebGPURenderer) {
    const device = (renderer.backend as unknown as { device?: PipelineDevice }).device;
    if (!device) return;
    const createAsync = device.createRenderPipelineAsync.bind(device);
    const create = device.createRenderPipeline.bind(device);
    device.createRenderPipelineAsync = (descriptor) =>
      createAsync(descriptor).then((pipeline) => {
        this.count++;
        return pipeline;
      });
    device.createRenderPipeline = (descriptor) => {
      this.count++;
      return create(descriptor);
    };
  }

  /** The compile starts now; earlier pipelines belong to setup. */
  begin(): void {
    this.startCount = this.count;
    this.startTime = performance.now();
  }

  /** 0 to 0.99 of the compile's expected time; the Enter sheet is the last step. */
  fraction(): number {
    const share = Math.min(1, (this.count - this.startCount) / EXPECTED_COMPILE_PIPELINES);
    const at = share * (TIME_AT_PIPELINE_SHARE.length - 1);
    const i = Math.min(TIME_AT_PIPELINE_SHARE.length - 2, Math.floor(at));
    const a = TIME_AT_PIPELINE_SHARE[i];
    const b = TIME_AT_PIPELINE_SHARE[i + 1];
    return Math.min(0.99, a + (b - a) * (at - i));
  }

  /** Seconds left, projected from the time spent so far, or null too early. */
  secondsLeft(): number | null {
    const elapsed = (performance.now() - this.startTime) / 1000;
    const done = this.fraction();
    if (elapsed < 3 || done < 0.05) return null;
    return (elapsed * (1 - done)) / done;
  }
}
