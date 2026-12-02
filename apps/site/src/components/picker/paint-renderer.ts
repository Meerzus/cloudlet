import { CYCLE_MS, FLOW, FLOW_FPS, tileSize, type Size } from '@/lib/paint-layout';
import type { CalmMap } from '@/lib/paint-calm';
import type { BleedOrigin } from '@/lib/paint-origin';
import { EDGE_RAGGED, type SectionEdges } from '@/lib/paint-section';
import { LUT_SIZE } from '@/lib/picker-ramp';
import { PaintFluid } from './paint-fluid';
import { PAINT_FRAGMENT, PAINT_VERTEX } from './paint-shader';


export interface PaintLayout {
  /**
   * `fixed`: the canvas covers the window and is drawn again on every scroll (the paint moves with the
   * page). `page`: it covers the whole page at a reduced scale and is drawn only on a change, so
   * scrolling costs nothing — for a software WebGL, where one full-screen pass takes 60–80 ms.
   */
  readonly mode: 'fixed' | 'page';
  /** The window, CSS px: the frame spans its width (tileSize) and a bleed reaches its corners. */
  readonly viewport: Size;
  /** The page's height, CSS px: the canvas' height in `page` mode. */
  readonly pageHeight: number;
  /** The paper under the copy, in page coordinates. */
  readonly calm: CalmMap;
  /** The paper under the header's controls, in window coordinates (the header stays put): `fixed` mode only. */
  readonly headerCalm: CalmMap | null;
  /**
   * Paint in one section of a page (paint-section.tsx): "page" coordinates are the section's, and the
   * paint fades out above and below it (lib/paint-section.ts). Absent for paint under a whole page.
   */
  readonly edges?: SectionEdges;
}

export interface PaintOptions {
  /** A canvas that shows what lies under it where the paint fades out (a section's edges); opaque otherwise. */
  readonly transparent?: boolean;
  /**
   * The context was lost (`false`: the GPU was reset, the laptop slept) or has come back and is drawn
   * again (`true`). While it is lost the canvas shows nothing: the page shows its flat color instead.
   */
  readonly onContext?: (live: boolean) => void;
}

/** Length of a bleed (§8.3). */
export const BLEED_MS = 700;
/** Device px per CSS px, at most (§8.9). */
const MAX_DPR = 1.5;
/** `page` mode: device px per CSS px, and the canvas' longest side. */
const PAGE_SCALE = 0.5;
const PAGE_MAX = 8192;
/** The frame's brightness under the copy, at least: close to the ramp's end, where both ramps keep their paper. */
export const LIFT = 0.97;
const GRAIN = 0.05;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

const UNIFORMS = [
  'uMaterial',
  'uFrom',
  'uTo',
  'uCalm',
  'uCalmSize',
  'uSize',
  'uDpr',
  'uScroll',
  'uWidth',
  'uTile',
  'uPhase',
  'uFlow',
  'uHeaderCalm',
  'uHeaderCalmSize',
  'uInvert',
  'uLift',
  'uOrigin',
  'uOriginRadius',
  'uBleed',
  'uReach',
  'uGrain',
  'uStir',
  'uStirOn',
  'uEdges',
  'uRagged',
] as const;
type Uniform = (typeof UNIFORMS)[number];

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  if (process.env.NODE_ENV !== 'production') console.error(gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

/**
 * Releases pending on a canvas: a renderer destroyed lets its context go a task later, unless a new
 * renderer takes the same canvas first (React's StrictMode mounts an effect twice on one element).
 */
const releasing = new WeakMap<HTMLCanvasElement, number>();

/** Everything the context holds; built again from the renderer's state when a lost context comes back. */
interface Resources {
  readonly program: WebGLProgram;
  readonly locations: Record<Uniform, WebGLUniformLocation | null>;
  readonly vao: WebGLVertexArrayObject | null;
  readonly material: WebGLTexture | null;
  readonly luts: readonly [WebGLTexture | null, WebGLTexture | null];
  readonly calm: WebGLTexture | null;
  readonly headerCalm: WebGLTexture | null;
}

function texture(gl: WebGL2RenderingContext, filter: number): WebGLTexture | null {
  const handle = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, handle);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return handle;
}

/**
 * Draws the paint under the whole color picker landing — or inside one section of another page
 * (`PaintLayout.edges`) — with raw WebGL 2 (COLOR_PICKER §8.2–§8.3,
 * §8.9): one long frame laid along the page, one ramp, the paper lifted under the copy, a slow flow
 * and a bleed out of a control when the ramp jumps. Discipline: at most 1.5 device px per CSS px;
 * frames only while active (a visible tab), at FLOW_FPS while it only flows, every frame while it
 * scrolls or bleeds; still (no flow, no bleed) when motion is off.
 */
export class PaintRenderer {
  /** A renderer showing `lut` over a blank frame, or null when there is no WebGL 2 or the shader does not compile. */
  static create(canvas: HTMLCanvasElement, lut: Uint8Array, options: PaintOptions = {}): PaintRenderer | null {
    window.clearTimeout(releasing.get(canvas));
    releasing.delete(canvas);
    // A transparent canvas takes the shader's premultiplied output as it is.
    const transparent = options.transparent === true;
    const gl = canvas.getContext('webgl2', { alpha: transparent, antialias: false, depth: false, stencil: false, premultipliedAlpha: transparent, powerPreference: 'low-power' });
    if (!gl || gl.isContextLost()) return null;
    const renderer = new PaintRenderer(canvas, gl, lut, options.onContext);
    if (renderer.live) return renderer;
    renderer.destroy();
    return null;
  }

  /** The context's objects; null while it is lost (or when the shader failed to build). */
  private res: Resources | null = null;
  /** The ramp in each slot: the old one under a bleed, and the one shown. Kept to fill a restored context. */
  private from: Uint8Array;
  private to: Uint8Array;
  /** The long frame, kept to upload again into a restored context. */
  private source: TexImageSource | null = null;
  private destroyed = false;
  private layout: PaintLayout | null = null;
  private aspect = 1 / 3;
  private scale = 1;
  private scroll = 0;
  private invert = false;
  private origin: BleedOrigin | null = null;
  private reach = 0;
  /** Start of the running bleed (performance.now()), or null when the paint has settled. */
  private bleedStart: number | null = null;
  private frame = 0;
  private active = true;
  private moving = true;
  private hasFrame = false;
  private stale = true;
  /** Flow time, ms: advances only while frames are drawn, so the flow resumes where it was left. */
  private clock = 0;
  private lastTick: number | null = null;
  private lastDraw = 0;
  /** The paint as a liquid the cursor stirs, created on its first move (a mouse or a trackpad, the canvas fixed, motion on). */
  private fluid: PaintFluid | null | undefined;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    lut: Uint8Array,
    private readonly onContext: ((live: boolean) => void) | undefined,
  ) {
    this.from = lut;
    this.to = lut;
    this.res = this.build();
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
  }

  /** Whether the context draws: false while it is lost and until it comes back. */
  get live(): boolean {
    return this.res !== null;
  }

  /**
   * A lost context (a GPU reset, a laptop's sleep): its objects are gone. Preventing the default lets
   * the browser give the context back (`webglcontextrestored`); until then nothing is drawn.
   */
  private readonly lost = (event: Event) => {
    event.preventDefault();
    if (!this.res) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.settle();
    this.res = null;
    // The liquid's targets went with the context: it starts again, still, on the next move.
    this.fluid = undefined;
    this.onContext?.(false);
  };

  /** The context is back, empty: everything is built again from the state kept here, then drawn. */
  private readonly restored = () => {
    if (this.destroyed || this.res) return;
    this.res = this.build();
    if (!this.res) return;
    this.lastTick = null;
    this.touch();
    this.onContext?.(true);
  };

  /** Compiles the program and fills the context from the renderer's state: the frame, both ramps, the calm maps. */
  private build(): Resources | null {
    const { gl } = this;
    const vertex = compile(gl, gl.VERTEX_SHADER, PAINT_VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, PAINT_FRAGMENT);
    const program = gl.createProgram();
    if (!vertex || !fragment || !program) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const material = texture(gl, gl.LINEAR_MIPMAP_LINEAR);
    // Until a frame arrives: one white texel, so a flat ramp shows as it is.
    if (this.source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.generateMipmap(gl.TEXTURE_2D);
    const luts = [texture(gl, gl.LINEAR), texture(gl, gl.LINEAR)] as const;
    for (const [slot, lut] of [this.from, this.to].entries()) {
      gl.bindTexture(gl.TEXTURE_2D, luts[slot]!);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    }
    const map = (calm: CalmMap | null | undefined) => {
      const handle = texture(gl, gl.LINEAR);
      if (calm) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, calm.width, calm.height, 0, gl.RED, gl.UNSIGNED_BYTE, calm.data);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
      return handle;
    };
    return {
      program,
      locations: Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Record<Uniform, WebGLUniformLocation | null>,
      vao: gl.createVertexArray(),
      material,
      luts,
      calm: map(this.layout?.calm),
      headerCalm: map(this.layout?.headerCalm),
    };
  }

  /** Puts the decoded long frame (an <img>, a bitmap) under the ramp; redraws once. */
  setFrame(source: TexImageSource, width: number, height: number) {
    const { gl, res } = this;
    this.source = source;
    this.aspect = width / Math.max(1, height);
    this.hasFrame = true;
    if (res) {
      gl.bindTexture(gl.TEXTURE_2D, res.material);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.touch();
  }

  /** Sizes the drawing buffer for the mode and takes the page's calm map; draws at once. */
  setLayout(layout: PaintLayout) {
    const { gl } = this;
    const { viewport, pageHeight } = layout;
    const height = layout.mode === 'fixed' ? viewport.height : pageHeight;
    this.scale = layout.mode === 'fixed' ? Math.min(MAX_DPR, window.devicePixelRatio || 1) : Math.min(PAGE_SCALE, PAGE_MAX / Math.max(1, height, viewport.width));
    const w = Math.max(1, Math.round(viewport.width * this.scale));
    const h = Math.max(1, Math.round(height * this.scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const { res } = this;
    if (res && layout.calm !== this.layout?.calm) {
      gl.bindTexture(gl.TEXTURE_2D, res.calm);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, layout.calm.width, layout.calm.height, 0, gl.RED, gl.UNSIGNED_BYTE, layout.calm.data);
    }
    if (res && layout.headerCalm && layout.headerCalm !== this.layout?.headerCalm) {
      gl.bindTexture(gl.TEXTURE_2D, res.headerCalm);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, layout.headerCalm.width, layout.headerCalm.height, 0, gl.RED, gl.UNSIGNED_BYTE, layout.headerCalm.data);
    }
    this.layout = layout;
    this.fluid?.resize(viewport.width, viewport.height);
    this.stale = true;
    this.draw(performance.now());
  }

  /** The page's scroll, CSS px: a `fixed` canvas draws the part of the page in the window. */
  setScroll(y: number) {
    if (y === this.scroll) return;
    this.fluid?.scroll(y - this.scroll);
    this.scroll = y;
    if (this.layout?.mode === 'fixed') this.touch();
  }

  /** The dark theme reads the frame upside down: its paper is the deep end of the ramp. Shown at once. */
  setInvert(invert: boolean) {
    if (invert === this.invert) return;
    this.invert = invert;
    this.settle();
    this.touch();
  }

  /** Shows a ramp: at once (no origin, dragging, motion off) or spreading out of `origin` over BLEED_MS. */
  paint(lut: Uint8Array, origin: BleedOrigin | null) {
    if (origin && this.active && this.moving && this.layout) {
      // A jump during a bleed keeps the old paint underneath and restarts the spread with the new one.
      if (this.bleedStart === null) this.upload(0, this.to);
      this.origin = origin;
      this.reach = this.reachFrom(origin, this.layout.viewport) + 160;
      this.bleedStart = performance.now();
    } else {
      this.upload(0, lut);
      this.bleedStart = null;
    }
    this.to = lut;
    this.upload(1, lut);
    this.touch();
  }

  /** The cursor moved to (x, y), CSS px in the window: it stirs the paint. */
  pointerMove(x: number, y: number) {
    const fluid = this.inkFluid();
    if (!fluid) return;
    fluid.move(x, y);
    this.touch();
  }

  /** A click at (x, y), CSS px in the window: a swirl round it. */
  pointerDown(x: number, y: number) {
    const fluid = this.inkFluid();
    if (!fluid) return;
    fluid.click(x, y);
    this.touch();
  }

  /** The cursor left the window. */
  pointerLeave() {
    this.fluid?.leave();
  }

  /** Where the paint shown at (x, y), CSS px in the window, was stirred from: a shift in CSS px. */
  stirredAt(x: number, y: number): { readonly x: number; readonly y: number } {
    return this.fluid && this.moving && this.layout?.mode === 'fixed' ? this.fluid.offsetAt(x, y) : { x: 0, y: 0 };
  }

  /** The fluid, created on demand; null where there is none (no float targets, still or page-sized paint). */
  private inkFluid(): PaintFluid | null {
    if (!this.res || !this.moving || !this.active || this.layout?.mode !== 'fixed') return null;
    if (this.fluid === undefined) {
      this.fluid = PaintFluid.create(this.gl);
      this.fluid?.resize(this.layout.viewport.width, this.layout.viewport.height);
    }
    return this.fluid;
  }

  /** Motion off (reduced motion, a software WebGL): a still frame at the start of the cycle, no loop, no bleed. */
  setMoving(moving: boolean) {
    this.moving = moving;
    if (!moving) {
      this.clock = 0;
      this.settle();
      this.fluid?.reset();
    }
    this.touch();
  }

  /** In a visible tab: off, no frame is drawn; back on, the loop resumes. */
  setActive(active: boolean) {
    this.active = active;
    this.lastTick = null;
    if (!active) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      // A bleed never resumes later: the new paint is simply there.
      this.settle();
      this.stale = true;
    } else this.schedule();
  }

  /**
   * The flow and the scene as the paint shows them now, for working out the color under a point
   * (lib/paint-sample.ts): the cycle's phase, its amplitude (0 while the picture stands still) and
   * whether the frame is read upside down.
   */
  get flowState(): { readonly phase: number; readonly flow: number; readonly invert: boolean } {
    return { phase: (this.clock % CYCLE_MS) / CYCLE_MS, flow: this.hasFrame && this.moving ? FLOW : 0, invert: this.invert };
  }

  /** Whether frames keep coming without a change: the flow runs. */
  get looping(): boolean {
    return this.active && this.moving && this.hasFrame && this.layout?.mode === 'fixed';
  }

  /**
   * Frees the context's objects and lets the context itself go (`WEBGL_lose_context`) a task later:
   * a browser keeps only a few contexts, and a page left without releasing its own holds on to one
   * until garbage collection. A renderer created on the same canvas before then keeps it.
   */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { gl, res, canvas } = this;
    canvas.removeEventListener('webglcontextlost', this.lost);
    canvas.removeEventListener('webglcontextrestored', this.restored);
    if (res) {
      gl.deleteProgram(res.program);
      if (res.vao) gl.deleteVertexArray(res.vao);
      for (const handle of [res.material, res.calm, res.headerCalm, ...res.luts]) if (handle) gl.deleteTexture(handle);
      this.fluid?.destroy();
    }
    this.res = null;
    this.fluid = undefined;
    const release = gl.getExtension('WEBGL_lose_context');
    if (!release || gl.isContextLost()) return;
    releasing.set(
      canvas,
      window.setTimeout(() => {
        releasing.delete(canvas);
        if (!gl.isContextLost()) release.loseContext();
      }, 0),
    );
  }

  /** Distance from the origin's centre to the farthest corner of the window, CSS px. */
  private reachFrom(origin: BleedOrigin, viewport: Size): number {
    const cx = origin.x + origin.width / 2;
    const cy = origin.y + origin.height / 2;
    const top = this.scroll;
    return Math.max(...[0, viewport.width].flatMap((x) => [top, top + viewport.height].map((y) => Math.hypot(x - cx, y - cy))));
  }

  /** Ends a running bleed: the new paint is simply there. */
  private settle() {
    if (this.bleedStart === null) return;
    this.upload(0, this.to);
    this.bleedStart = null;
  }

  private touch() {
    this.stale = true;
    this.schedule();
  }

  private upload(slot: 0 | 1, lut: Uint8Array) {
    if (slot === 0) this.from = lut;
    else this.to = lut;
    const { gl, res } = this;
    if (!res) return;
    gl.bindTexture(gl.TEXTURE_2D, res.luts[slot]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
  }

  private schedule() {
    if (!this.res || !this.active || this.frame) return;
    if (!this.stale && !this.looping) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      // Only flowing: hold to FLOW_FPS. A scroll, a bleed or a change draws on the next frame.
      if (!this.stale && this.bleedStart === null && now - this.lastDraw < 1000 / FLOW_FPS - 2) {
        this.tick(now);
        this.schedule();
        return;
      }
      this.draw(now);
    });
  }

  private tick(now: number) {
    if (this.moving && this.lastTick !== null) this.clock += Math.min(100, now - this.lastTick);
    this.lastTick = now;
  }

  /** Draws one frame now; keeps scheduling while it bleeds or flows. */
  private draw(now: number) {
    const { gl, layout, res } = this;
    if (!res || !layout || !this.active) return;
    const u = res.locations;
    this.tick(now);
    let progress = 1;
    if (this.bleedStart !== null) {
      progress = Math.min(1, (performance.now() - this.bleedStart) / BLEED_MS);
      if (progress >= 1) this.settle();
    }
    const fixed = layout.mode === 'fixed';
    const tile = tileSize(layout.viewport, this.aspect);
    const origin = this.origin ?? { x: 0, y: 0, width: 0, height: 0, radius: 0 };
    // The liquid moves first, in its own targets; then the paint reads where it carried each point from.
    const stirring = fixed && this.moving && this.fluid ? this.fluid.awake(now) : false;
    if (stirring) this.fluid!.step(now);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(res.program);
    gl.bindVertexArray(res.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    [res.material, res.luts[0], res.luts[1], res.calm, res.headerCalm, stirring ? this.fluid!.field : null].forEach((handle, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, handle);
    });
    gl.uniform1i(u.uMaterial, 0);
    gl.uniform1i(u.uFrom, 1);
    gl.uniform1i(u.uTo, 2);
    gl.uniform1i(u.uCalm, 3);
    gl.uniform1i(u.uHeaderCalm, 4);
    gl.uniform1i(u.uStir, 5);
    gl.uniform1f(u.uStirOn, stirring ? 1 : 0);
    const header = fixed ? layout.headerCalm : null;
    gl.uniform2f(u.uHeaderCalmSize, header ? header.width * header.scale : 0, header ? header.height * header.scale : 0);
    gl.uniform2f(u.uCalmSize, layout.calm.width * layout.calm.scale, layout.calm.height * layout.calm.scale);
    gl.uniform2f(u.uSize, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uDpr, this.scale);
    gl.uniform1f(u.uScroll, fixed ? this.scroll : 0);
    gl.uniform1f(u.uWidth, layout.viewport.width);
    gl.uniform2f(u.uTile, tile.width, tile.height);
    gl.uniform1f(u.uPhase, (this.clock % CYCLE_MS) / CYCLE_MS);
    gl.uniform1f(u.uFlow, this.hasFrame && this.moving ? FLOW : 0);
    gl.uniform1f(u.uInvert, this.invert ? 1 : 0);
    gl.uniform1f(u.uLift, LIFT);
    gl.uniform4f(u.uOrigin, origin.x + origin.width / 2, origin.y + origin.height / 2, origin.width / 2, origin.height / 2);
    gl.uniform1f(u.uOriginRadius, Math.min(origin.radius, origin.width / 2, origin.height / 2));
    gl.uniform1f(u.uBleed, this.bleedStart === null ? 1 : easeOut(progress));
    gl.uniform1f(u.uReach, this.reach);
    gl.uniform1f(u.uGrain, this.hasFrame ? GRAIN : 0);
    const edges = layout.edges;
    gl.uniform3f(u.uEdges, edges?.top ?? 0, edges?.height ?? 0, edges?.bottom ?? 0);
    gl.uniform1f(u.uRagged, EDGE_RAGGED);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.lastDraw = now;
    this.stale = this.bleedStart !== null || (stirring && this.fluid!.awake());
    this.schedule();
  }
}
