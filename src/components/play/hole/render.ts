import { PRINT_N, frame, moving, ray, type Body, type Hit, type Track, type V3, type V4 } from './physics';
import { ADD_F, FULL_V, SHOW_F, TRACE_F } from './shaders';

export type Eye = { x: V3; u: V4; axes: [V3, V3, V3]; t: number; tan: number };
/** `hit` is missing for prints that didn't come off a reel */
export type Loose = { hit: Hit | null; track: Track; layer: number };
export const LOOSE = 3;
export const PW = 540, PH = 360;

export function createRenderer(canvas: HTMLCanvasElement, layers: number) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no webgl2');
  const hdr = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_half_float_linear');
  const prog = (f: string) => {
    const p = gl.createProgram()!;
    for (const [t, s] of [[gl.VERTEX_SHADER, FULL_V], [gl.FRAGMENT_SHADER, f]] as const) {
      const h = gl.createShader(t)!;
      gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h) ?? 'shader');
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    const at = new Map<string, WebGLUniformLocation | null>();
    return { p, u: (n: string) => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n)!; } };
  };
  const trace = prog(TRACE_F), show = prog(SHOW_F), add = prog(ADD_F);
  gl.bindVertexArray(gl.createVertexArray());

  const photos = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, photos);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.RGBA8, PW, PH, layers + LOOSE); // the last few are for thrown prints
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, w, gl.CLAMP_TO_EDGE);
  const pad = document.createElement('canvas');
  pad.width = PW; pad.height = PH;
  const g2 = pad.getContext('2d', { willReadFrequently: true })!;
  let stale = false;
  function setPhoto(i: number, img: CanvasImageSource, iw: number, ih: number) {
    const k = Math.max(PW / iw, PH / ih), w = iw * k, h = ih * k;
    // faces are usually in the top half of a tall one
    g2.drawImage(img, (PW - w) / 2, (PH - h) * (h > w ? 0.3 : 0.5), w, h);
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.texSubImage3D(gl!.TEXTURE_2D_ARRAY, 0, 0, 0, i, PW, PH, 1, gl!.RGBA, gl!.UNSIGNED_BYTE, pad);
    stale = true;
  }

  const tracks = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, tracks);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, PRINT_N, 9);
  for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST);
  function setTrack(i: number, t: Track) {
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, i * 3, PRINT_N, 3, gl!.RGBA, gl!.FLOAT, t.data);
  }

  const img = gl.createTexture(), fbo = gl.createFramebuffer(), sum = gl.createTexture(), sumFbo = gl.createFramebuffer();
  let shots = 0;
  let W = 1, Ht = 1, w = 1, h = 1;
  function resize(scale: number) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    Ht = canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    // the light is traced at a fixed budget of rays and scaled up to the screen
    const k = Math.min(1, Math.sqrt((1.1e6 * scale) / (W * Ht)));
    w = Math.max(1, Math.round(W * k)); h = Math.max(1, Math.round(Ht * k));
    shots = 0;
    for (const [unit, tex, target] of [[gl!.TEXTURE2, img, fbo], [gl!.TEXTURE3, sum, sumFbo]] as const) {
      gl!.activeTexture(unit);
      gl!.bindTexture(gl!.TEXTURE_2D, tex);
      if (hdr) gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA16F, w, h, 0, gl!.RGBA, gl!.HALF_FLOAT, null);
      else gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, w, h, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR_MIPMAP_LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
      for (const q of [gl!.TEXTURE_WRAP_S, gl!.TEXTURE_WRAP_T]) gl!.texParameteri(gl!.TEXTURE_2D, q, gl!.CLAMP_TO_EDGE);
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, target);
      gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, tex, 0);
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
  }

  /** the light that lands at a point on the screen, −1..1 with y up */
  function aim(e: Eye, nx: number, ny: number): Body {
    const d: V3 = [nx * e.tan * (W / Ht), ny * e.tan, 1], l = Math.hypot(...d);
    return ray(e.x, e.u, frame(e.x, e.u, e.axes), [d[0] / l, d[1] / l, d[2] / l], e.t);
  }

  function draw(e: Eye, s: { gone: number[]; loose: (Loose | null)[]; hover: Hit | null; light: number; glow: number; fade: number; goat: [V3, V3]; found: number; open: boolean }, time: number) {
    gl!.activeTexture(gl!.TEXTURE0);
    if (stale) { gl!.generateMipmap(gl!.TEXTURE_2D_ARRAY); stale = false; }
    const f = frame(e.x, e.u, e.axes);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
    gl!.viewport(0, 0, w, h);
    gl!.useProgram(trace.p);
    const u = trace.u;
    gl!.uniform1i(u('uPhotos'), 0); gl!.uniform1i(u('uTracks'), 1); gl!.uniform1i(u('uLayers'), layers);
    gl!.uniform2f(u('uLens'), e.tan * (W / Ht), e.tan); gl!.uniform1f(u('uPix'), (2 * e.tan) / h);
    gl!.uniform3f(u('uX'), ...e.x); gl!.uniform4f(u('uU'), ...e.u);
    f.forEach((v, i) => gl!.uniform4f(u(`uE${i}`), ...v));
    gl!.uniform3f(u('uGoat'), ...s.goat[0]); gl!.uniform3f(u('uGoatR'), ...s.goat[1]); gl!.uniform1f(u('uFound'), s.found);
    gl!.uniform1f(u('uAny'), s.loose.some(Boolean) ? 1 : 0);
    gl!.uniform1f(u('uT'), e.t); gl!.uniform1f(u('uInside'), Math.hypot(...e.x) < 1 ? 1 : 0); gl!.uniform1f(u('uLight'), s.light);
    gl!.uniform4ui(u('uGone'), s.gone[0], s.gone[1], s.gone[2], s.gone[3]);
    gl!.uniform2f(u('uHover'), s.hover?.ring ?? -1, s.hover?.frame ?? -1);
    gl!.uniform4fv(u('uPrint[0]'), new Float32Array(s.loose.flatMap((q) => (q ? [q.track.t0, q.track.end, q.layer, q.hit ? q.hit.ring * 64 + q.hit.frame : -1] : [0, 0, 0, 0]))));
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    // while the shutter's open, every frame lands on the same piece of film
    const long = s.open && hdr;
    if (long) {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, sumFbo);
      if (!shots) { gl!.clearColor(0, 0, 0, 1); gl!.clear(gl!.COLOR_BUFFER_BIT); }
      gl!.useProgram(add.p);
      gl!.activeTexture(gl!.TEXTURE2);
      gl!.generateMipmap(gl!.TEXTURE_2D);
      gl!.uniform1i(add.u('uImg'), 2);
      gl!.enable(gl!.BLEND); gl!.blendFunc(gl!.ONE, gl!.ONE);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      gl!.disable(gl!.BLEND);
      shots++;
    } else shots = 0;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.activeTexture(long ? gl!.TEXTURE3 : gl!.TEXTURE2);
    gl!.generateMipmap(gl!.TEXTURE_2D);
    gl!.viewport(0, 0, W, Ht);
    gl!.useProgram(show.p);
    gl!.uniform1i(show.u('uImg'), long ? 3 : 2); gl!.uniform1f(show.u('uGain'), long ? 1 / shots : 1); gl!.uniform1f(show.u('uTime'), time); gl!.uniform1f(show.u('uGlow'), s.glow); gl!.uniform1f(show.u('uFade'), s.fade);
    gl!.uniform2f(show.u('uSize'), w, h);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }
  return { draw, resize, setPhoto, setTrack, aim, still: (x: V3) => moving(x, [0, 0, 0]), destroy: () => gl.getExtension('WEBGL_lose_context')?.loseContext() };
}
export type Renderer = ReturnType<typeof createRenderer>;
