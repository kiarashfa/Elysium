import { PerspectiveCamera, Scene } from 'three';
import { parseFlags } from './core/debug';
import { DebugOverlaySystem } from './core/debugOverlay';
import { EventBus } from './core/events';
import type { GameEvents } from './core/gameEvents';
import { auditPostcardBookmarks } from './core/postcards';
import { Rng } from './core/prng';
import { QualityState } from './core/quality';
import { isWindowsPlatform } from './core/platform';
import { DomeSystem } from './dome/domeSystem';
import { interiorHazeStrength, shaftStrength } from './dome/interiorHaze';
import { gradeParams } from './render/grade';
import { penumbraScale } from './dome/latticeField';
import { ExteriorSystem } from './exterior/exteriorTerrain';
import { StarshipSystem } from './starship/starshipSystem';
import { prepareStarshipPayload } from './starship/starshipModel';
import { FountainSystem } from './fountain/fountainSystem';
import { FOG_EXTINCTION_PER_METER } from './exterior/marsAerialPerspective';
import { PhysicsSystem } from './physics/physicsWorld';
import { InteractionSystem } from './player/interaction';
import { PlayerSystem } from './player/playerSystem';
import { enableMainDetailLayer } from './render/layers';
import { OptimusExhibitSystem } from './robots/optimusExhibit';
import { prepareOptimusPayload } from './robots/optimus/optimusModel';
import { RobotsSystem } from './robots/robotsSystem';
import { VegetationSystem } from './vegetation/vegetationSystem';
import { RenderPipelineSystem } from './render/pipeline';
import { CompileProgress } from './render/compileProgress';
import { createRenderer, recommendedPixelRatio, requestAdapterSummary } from './render/renderer';
import { resolveGraphics, saveGraphicsChoice } from './core/graphics';
import type { RendererFailure } from './render/rendererFailure';
import { SkySystem } from './sky/skySystem';
import type { GameContext } from './runtime/context';
import { GameLoop } from './runtime/loop';
import { SystemRegistry } from './runtime/registry';
import { TramSystem } from './tram/tramSystem';
import { AudioEngineSystem } from './audio/engine';
import { createEntryScreen } from './ui/entryScreen';
import { PauseSystem } from './ui/pauseMenu';
import { DevOrbitSystem } from './world/devOrbit';
import { DoorsSystem } from './world/doors';
import { FreedomElevatorSystem } from './world/freedomElevator';
import { GroundworksSystem } from './world/groundworks';
import { OpsScreensSystem } from './world/opsScreens';
import { ParkAssemblySystem } from './world/parkAssembly';
import { PortalStationSystem } from './world/portalStation';
import { TestGallerySystem } from './world/testGallery';

// The year the first crew broke ground at Elysium Base.
const DEFAULT_SEED = 20520114;

let bootStage = 'entry';
let activeEntry: ReturnType<typeof createEntryScreen> | null = null;
let activeLoop: GameLoop | null = null;
let bootFinished = false;
let fatalShown = false;
let windowsPlatform = false;
let bootRendererFailure: Error | null = null;

function describeFailure(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

function showFatalError(title: string, error: unknown, detail = ''): void {
  if (fatalShown || reloading) return;
  fatalShown = true;
  activeLoop?.stop();
  const entry = activeEntry ?? createEntryScreen(document.body);
  activeEntry = entry;
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const diagnostics = [
    `Stage ${bootStage}`,
    describeFailure(error),
    detail,
    `${width}×${height} CSS px · device DPR ${window.devicePixelRatio.toFixed(2)} · render DPR ${recommendedPixelRatio(width, height).toFixed(2)}`,
    windowsPlatform ? 'Platform Windows' : 'Platform non-Windows',
  ]
    .filter(Boolean)
    .join(' · ');
  entry.showError(title, diagnostics);
}

const GPU_RETRY_KEY = 'elysium.gpu-retry';
let reloading = false;

/**
 * Reload the page after a fatal GPU failure during loading, at most once per
 * browser session. Returns false when the retry was already spent (or storage
 * is blocked), so the caller shows the failure instead.
 */
function reloadOnceAfterGpuFailure(): boolean {
  try {
    if (window.sessionStorage.getItem(GPU_RETRY_KEY) !== null) return false;
    window.sessionStorage.setItem(GPU_RETRY_KEY, '1');
  } catch {
    return false;
  }
  reloading = true;
  activeLoop?.stop();
  window.location.reload();
  return true;
}

/** A load that reached the park earns the next one its own retry. */
function clearGpuRetry(): void {
  try {
    window.sessionStorage.removeItem(GPU_RETRY_KEY);
  } catch {
    // Storage can be blocked; there is then no retry to clear.
  }
}

function yieldBrowserTask(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

async function boot(): Promise<void> {
  const entry = createEntryScreen(document.body);
  activeEntry = entry;
  windowsPlatform = isWindowsPlatform();
  bootStage = 'webgpu-gate';
  const flags = parseFlags();
  const validationMode = flags.view !== null || flags.pass !== 'final';

  const adapterSummary = await requestAdapterSummary();
  if (!adapterSummary) {
    entry.showError(
      'WebGPU required',
      'Elysium Commons is rendered with WebGPU only. Please visit with a current Chrome, Edge, or Safari on a supported GPU.',
    );
    return;
  }

  // The preset decides which shaders get compiled, so it is settled here and
  // a change reloads the page. `?tier=` (local development) wins over it.
  const graphics = resolveGraphics(adapterSummary, flags.tier);
  if (flags.tier === null) {
    entry.showGraphics({
      choice: graphics.choice,
      recommended: graphics.recommended,
      onChoose: (choice) => {
        saveGraphicsChoice(choice);
        window.location.reload();
      },
    });
  }

  // Start the two large CPU geometry builds as soon as the WebGPU gate has
  // passed. Their payloads are pure transferable data and do not touch the
  // renderer or scene, so they can overlap renderer initialization and the
  // ordered system setup below. Each system still awaits and installs its
  // completed asset at its original registry position.
  const starshipPayloadPromise = prepareStarshipPayload();
  const optimusPayloadPromise = prepareOptimusPayload();
  // If renderer setup fails before registry.init() reaches either owner, keep
  // these deliberately early promises observed so a worker failure cannot
  // become an unhandled rejection during the fatal boot path.
  void starshipPayloadPromise.catch(() => undefined);
  void optimusPayloadPromise.catch(() => undefined);

  const canvas = document.createElement('canvas');
  canvas.id = 'scene';
  document.body.prepend(canvas);

  entry.setProgress('render-pipeline', 0.05);
  bootStage = 'renderer-init';
  const handleRendererFailure = (failure: RendererFailure): void => {
    const detail = `${failure.api} ${failure.type}: ${failure.message}`;
    // A validation error drops at most one command buffer: a frame or a
    // shadow level short, never a reason to stop the visitor at the plate.
    if (!failure.fatal) {
      console.warn(`[renderer] ${detail}`);
      return;
    }
    // Device loss, out-of-memory and internal backend failures end this
    // device. During loading, try once more with a fresh page: a driver reset
    // usually leaves the next device healthy. A second failure is shown.
    if (!bootFinished) {
      bootRendererFailure = new Error(detail);
      if (reloadOnceAfterGpuFailure()) return;
    }
    showFatalError(
      failure.kind === 'device-lost' ? 'Graphics device lost' : 'Graphics error',
      failure.message,
      detail,
    );
  };
  const throwIfBootRendererFailed = (): void => {
    if (bootRendererFailure) throw bootRendererFailure;
  };
  let renderer;
  try {
    renderer = await createRenderer(canvas, flags.debug, handleRendererFailure);
    throwIfBootRendererFailed();
  } catch (error) {
    showFatalError('WebGPU initialization failed', error);
    return;
  }

  const compileProgress = new CompileProgress(renderer);
  const scene = new Scene();
  // Far plane covers the exterior skyline ring (~12 km); near stays tight for
  // close inspection. WebGPU float depth keeps the ratio artifact-free.
  const camera = new PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.08, 14000);

  const ctx: GameContext = {
    renderer,
    scene,
    camera,
    events: new EventBus<GameEvents>(),
    rng: new Rng(flags.seed ?? DEFAULT_SEED),
    flags,
    quality: new QualityState(graphics.tier),
    time: { elapsed: 0, sim: 0, frame: 0, paused: true },
  };

  let resizeFrame: number | null = null;
  const commitResize = (): void => {
    resizeFrame = null;
    if (fatalShown) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    // A hidden/minimized window reports 0x0; a 0-sized swapchain poisons
    // every render pass with validation errors. Keep the last real size.
    if (width === 0 || height === 0) return;
    const pixelRatio = recommendedPixelRatio(width, height) * ctx.quality.renderScale;
    // One atomic drawing-buffer change. Calling setPixelRatio() and setSize()
    // separately reallocates this renderer's very large target graph twice.
    renderer.setDrawingBufferSize(width, height, pixelRatio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    ctx.events.emit('render/resized', { width, height, renderScale: ctx.quality.renderScale });
  };
  const handleResize = (): void => {
    if (fatalShown || resizeFrame !== null) return;
    resizeFrame = window.requestAnimationFrame(commitResize);
  };
  window.addEventListener('resize', handleResize);

  enableMainDetailLayer(camera);

  const registry = new SystemRegistry();
  const pipeline = new RenderPipelineSystem();
  let tram: TramSystem;
  let optimus: OptimusExhibitSystem;
  if (flags.debug) registry.add(new DebugOverlaySystem());
  const sky = registry.add(new SkySystem());
  registry.add(new ExteriorSystem(pipeline));
  // Beyond the glass, with the terrain: the launch site is exterior scenery,
  // has no colliders and no interactions, and only has to exist before
  // `sealStaticShadowCasters` records the static bundle below.
  registry.add(new StarshipSystem(starshipPayloadPromise));
  registry.add(new DomeSystem(pipeline));
  const physics = registry.add(new PhysicsSystem());
  // Groundworks registers AFTER physics: its planter walls are real colliders,
  // so the rapier world has to exist when it initialises.
  registry.add(new GroundworksSystem(physics));
  if (flags.view === 'gallery') registry.add(new TestGallerySystem());
  if (flags.view) {
    // Fixed validation cameras inspect with orbit controls, not the player.
    registry.add(new DevOrbitSystem());
    registry.add(new PortalStationSystem(physics, null, null));
    const doors = registry.add(new DoorsSystem(physics, null));
    const assembly = registry.add(new ParkAssemblySystem(physics, null, null, doors));
    tram = registry.add(new TramSystem(physics, null, null));
    registry.add(new FreedomElevatorSystem(physics, null, null));
    const robots = registry.add(new RobotsSystem(null));
    optimus = registry.add(new OptimusExhibitSystem(optimusPayloadPromise));
    registry.add(new OpsScreensSystem(assembly, tram, robots));
    registry.add(new VegetationSystem(physics));
    registry.add(new FountainSystem(physics));
  } else {
    const player = registry.add(new PlayerSystem(physics));
    const interaction = registry.add(new InteractionSystem(player));
    registry.add(new PortalStationSystem(physics, player, interaction));
    const doors = registry.add(new DoorsSystem(physics, interaction));
    const assembly = registry.add(new ParkAssemblySystem(physics, player, interaction, doors));
    tram = registry.add(new TramSystem(physics, player, interaction));
    // After the tram: both share the caption override, and the later system
    // must be the elevator so its seated hint wins while a guest rides it.
    registry.add(new FreedomElevatorSystem(physics, player, interaction));
    const robots = registry.add(new RobotsSystem(player));
    optimus = registry.add(new OptimusExhibitSystem(optimusPayloadPromise));
    registry.add(new OpsScreensSystem(assembly, tram, robots));
    registry.add(new VegetationSystem(physics));
    // The fountain owns its own stone, water and spray; its four coping
    // planters are instanced by VegetationSystem into the shared foliage
    // palette, so the two are decoupled and the order here is free.
    registry.add(new FountainSystem(physics));
    const audio = registry.add(new AudioEngineSystem(player, robots, tram));
    registry.add(new PauseSystem(player, audio));
  }
  // The pipeline registers last: every system's scene contribution exists
  // before the pass graph is built.
  registry.add(pipeline);

  const postcardAudit = auditPostcardBookmarks();
  if (!postcardAudit.complete) {
    throw new Error(`Missing postcard bookmarks: ${postcardAudit.missing.join(', ')}`);
  }

  bootStage = 'systems-init';
  await registry.init(ctx, (label, index, total) => {
    bootStage = `init:${label}`;
    entry.setProgress(label, 0.1 + 0.8 * (index / Math.max(1, total)));
  });

  // The frozen world records its shadow bundle once, behind the entry screen.
  bootStage = 'static-shadow-seal';
  sky.sealStaticShadowCasters(scene);

  // Lay out the boot-time camera and live canvas textures once without
  // advancing simulation. The player begins inside a moving tram, so init()
  // alone has not yet copied that seated pose onto the camera.
  bootStage = 'initial-layout';
  registry.update(ctx, 0, 0);
  registry.lateUpdate(ctx, 0, 0);

  const finishWindowsBatch = async (): Promise<void> => {
    if (!windowsPlatform) {
      throwIfBootRendererFailed();
      return;
    }
    await pipeline.finishWarmup();
    await yieldBrowserTask();
    throwIfBootRendererFailed();
  };

  // Setup has pencilled the sheet; the shader compile inks it. The compile is
  // the one step whose length depends on the visitor's machine (about a
  // minute on an integrated GPU), so the plate shows its real progress and
  // the time left instead of holding a percentage.
  entry.setProgress('prewarm', 1);
  compileProgress.begin();
  // Synchronous pipelines count when created, in bursts the GPU process then
  // works through; easing the shown value toward the count lets the ink glide
  // through a burst instead of jumping.
  let inked = 0;
  const inkPlate = (): void => {
    const target = compileProgress.fraction();
    inked = Math.min(target, inked + Math.max(0.004, (target - inked) * 0.12));
    entry.setInking(inked, compileProgress.secondsLeft());
  };
  inkPlate();
  const inkTimer = window.setInterval(inkPlate, 250);
  // The scene compiles first, one awaited pipeline at a time, so the browser
  // can paint the plate between them. The final quad's warmup renders the
  // whole scene pass: run first, it handed the GPU process every scene
  // pipeline in one batch and froze the page for about 30 s.
  bootStage = 'scene-compile:arrival';
  await pipeline.compileSceneAsync();
  await finishWindowsBatch();
  bootStage = 'pipeline-compile';
  await pipeline.compileAsync();
  await finishWindowsBatch();

  if (!validationMode) {
    // Compile the ACTUAL scene pass at the same wide poses previously used as
    // fire-and-forget sneak renders. Three r185 defers uncached WebGPU builds
    // from render(), so those renders could still be compiling after BOARD.
    // Awaiting PassNode.compileAsync() keeps all of that work behind the plate.
    const arrivalPosition = camera.position.clone();
    const arrivalQuaternion = camera.quaternion.clone();

    camera.position.set(100, 80, 135);
    camera.lookAt(0, 20, 0);
    bootStage = 'scene-compile:wide-aerial';
    await pipeline.compileSceneAsync();
    await finishWindowsBatch();

    bootStage = 'scene-render:wide-aerial';
    pipeline.render();
    await finishWindowsBatch();

    camera.position.set(0, 4.2, 246);
    camera.lookAt(0, 2, 100);
    bootStage = 'scene-compile:portal';
    await pipeline.compileSceneAsync();
    await finishWindowsBatch();
    bootStage = 'scene-render:portal';
    pipeline.render();
    await finishWindowsBatch();

    camera.position.set(-40, 3, -30);
    camera.lookAt(-150, 4, -60);
    bootStage = 'scene-compile:west';
    await pipeline.compileSceneAsync();
    await finishWindowsBatch();
    bootStage = 'scene-render:west';
    pipeline.render();
    await finishWindowsBatch();

    // The broad poses must not leave camera-centred shadow maps committed far
    // from the arrival tram. Restore the real seat pose before BOARD.
    camera.position.copy(arrivalPosition);
    camera.quaternion.copy(arrivalQuaternion);
    bootStage = 'scene-compile:arrival-final';
    await pipeline.compileSceneAsync();
    await finishWindowsBatch();

    if (windowsPlatform) {
      // D3D12 gets one cached level per fenced submission. Combined with the
      // Windows-only lazy BundleGroup policy this records only the arrival
      // region now, never every spatial bundle × every clipmap level at once.
      sky.invalidateShadowLevels(true);
      let passes = 0;
      const passLimit = sky.staticShadowWarmupPassLimit();
      while (!sky.staticShadowWarmupComplete()) {
        if (passes++ >= passLimit) {
          // The warmup only front-loads work the live loop would otherwise do
          // one level per frame, so running out of passes (a hidden or resized
          // window can render nothing) is a slower first seconds, never a
          // reason to refuse to start.
          console.warn('[boot] Static shadow warmup stopped early; levels will fill during play.');
          break;
        }
        bootStage = `static-shadow-warmup:${passes}`;
        pipeline.render();
        await finishWindowsBatch();
      }
    } else {
      // Preserve the established Metal path exactly: all forced levels are
      // refreshed together, followed by the single final GPU fence.
      bootStage = 'static-shadow-warmup';
      sky.invalidateShadowLevels();
      pipeline.render();
      await pipeline.finishWarmup();
      throwIfBootRendererFailed();
    }
  }

  window.clearInterval(inkTimer);
  inkPlate();
  throwIfBootRendererFailed();
  bootStage = 'game-loop';
  const loop = new GameLoop(ctx, registry);
  activeLoop = loop;
  let firstGameplayFramePending = false;
  loop.renderFrame = () => {
    pipeline.render();
    if (!firstGameplayFramePending) return;
    firstGameplayFramePending = false;
    ctx.events.emit('render/started', { arrival: true });
  };
  loop.onFrameEnd = (timing) => {
    ctx.quality.submitFrame(timing.frameIntervalMs);
  };
  loop.start();

  if (flags.debug) {
    // Console/automation handle for live inspection (agents + humans).
    // step(n) renders n synthetic frames even while rAF is throttled.
    (window as unknown as { __elysium: object }).__elysium = {
      ctx,
      registry,
      loop,
      penumbraScale,
      shaftStrength,
      interiorHazeStrength,
      gradeParams,
      fogExtinction: FOG_EXTINCTION_PER_METER,
      step: (n = 1, dtMs = 1000 / 60): number => {
        for (let i = 0; i < n; i++) loop.manualStep(dtMs);
        return ctx.time.frame;
      },
    };
  }

  if (import.meta.env.DEV && !validationMode && flags.profileArrival) {
    const { installArrivalProfiler } = await import('./core/arrivalProfiler');
    installArrivalProfiler({
      ctx,
      loop,
      registry,
      tramSnapshot: () => tram.debugSnapshot(),
      shadowSnapshot: () => sky.debugShadowSnapshot(),
    });
  }

  // The Optimus court is a walk from the arrival platform. Its other detail
  // levels share the visible level's programs (instance attributes and one
  // shared figure material), so this pass is short, but it still runs behind
  // the Enter sheet and, if the visitor boards first, during the ride.
  if (!validationMode) {
    void optimus
      .compileAllLods(async () => {
        await pipeline.compileSceneAsync();
        await finishWindowsBatch();
        pipeline.render();
        await finishWindowsBatch();
      })
      .catch((error: unknown) => {
        console.warn('[boot] Optimus detail levels will compile on first sight.', error);
      });
  }

  bootStage = 'board';
  if (!validationMode) {
    await entry.showEnter();
    throwIfBootRendererFailed();
  }
  entry.hide();
  ctx.events.emit('park/entered', { arrival: !validationMode });
  // Audio is gesture-armed (silently) by park/entered. The render callback
  // releases it only after this first unpaused gameplay frame is submitted.
  firstGameplayFramePending = !validationMode;
  ctx.time.paused = false;
  bootFinished = true;
  bootStage = 'running';
  clearGpuRetry();
}

void boot().catch((error) => {
  showFatalError('Loading failed', error);
});
