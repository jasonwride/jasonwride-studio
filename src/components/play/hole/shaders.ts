import { PRINT_DT, RINGS } from './physics';
const f1 = (n: number) => n.toFixed(6);

export const FULL_V = `#version 300 es
precision highp float;
out vec2 vQ;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vQ = p * 2. - 1.; gl_Position = vec4(vQ, 0., 1.); }`;

/** Follows each pixel's light backwards. Same equations as physics.ts. */
export const TRACE_F = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 vQ;
out vec4 o;
uniform vec2 uLens;             // half-width and half-height of the view at distance 1
uniform float uPix;             // how wide one pixel is at distance 1
uniform vec3 uX;
uniform vec4 uU, uE0, uE1, uE2; // the observer: time first
uniform float uT, uInside, uLight, uAny;
uniform sampler2DArray uPhotos;
uniform int uLayers;
uniform uvec4 uGone;            // frames already off each reel
uniform sampler2D uTracks;
uniform vec4 uPrint[3];         // start time, last sample, photo, reel * 64 + frame
uniform vec2 uHover;            // reel, frame
const vec4 RING[4] = vec4[4](${RINGS.map((r) => `vec4(${[r.mid, r.half, r.n, r.spin].map(f1).join(',')})`).join(', ')});

float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + 1.), f.x), f.y), f.z);
}
/** what a change in frequency does to a colour: brighter and bluer coming at you, dim and red going away */
vec3 shift(vec3 c, float g) { g = clamp(g, .02, 2.4); return c * pow(vec3(g), vec3(2.3, 3.1, 4.1)); }

void flow(vec3 x, vec3 p, float pt, out vec4 u, out vec3 dp) {
  float r = length(x), f = 1. / r; vec3 n = x * f;
  float np = dot(n, p), s = np - pt;
  u = vec4(p - f * s * n, -pt + f * s);
  dp = n * (-.5 * s * s * f * f) + (p - n * np) * (s * f * f);
}
float metric(vec3 x, vec4 a, vec4 b) { float r = length(x); vec3 n = x / r; return dot(a.xyz, b.xyz) - a.w * b.w + (a.w + dot(n, a.xyz)) * (b.w + dot(n, b.xyz)) / r; }

// a goat, in the stars. Only somebody who goes looking will find it
const int GN = 13;
const vec2 GP[13] = vec2[13](vec2(-.62,.16), vec2(.3,.2), vec2(.5,.52), vec2(.86,.4), vec2(.8,.22), vec2(.42,-.1), vec2(-.55,-.16), vec2(-.5,-.72), vec2(.36,-.72), vec2(-.8,.34), vec2(.36,.9), vec2(.1,.98), vec2(.74,.02));
const ivec2 GL[14] = ivec2[14](ivec2(0,1), ivec2(1,2), ivec2(2,3), ivec2(3,4), ivec2(4,5), ivec2(5,6), ivec2(6,0), ivec2(6,7), ivec2(5,8), ivec2(0,9), ivec2(2,10), ivec2(10,11), ivec2(4,12), ivec2(1,5));
uniform vec3 uGoat, uGoatR;
uniform float uFound;
vec3 goat(vec3 d, float foot) {
  float z = dot(d, uGoat);
  if (z < .985) return vec3(0.);
  vec2 q = vec2(dot(d, uGoatR), dot(d, cross(uGoatR, uGoat))) / z / .1;
  float w = max(foot / .1, .016), line = 0., star = 0.;
  for (int i = 0; i < 14; i++) {
    vec2 a = GP[GL[i].x], b = GP[GL[i].y] - a, p = q - a;
    float l = length(p - b * clamp(dot(p, b) / dot(b, b), .08, .92));
    line = max(line, smoothstep(w * 1.2, w * .3, l));
  }
  for (int i = 0; i < GN; i++) { vec2 p = q - GP[i]; star += exp(-dot(p, p) / (w * w * 5.)); }
  return vec3(.75, .87, 1.) * (star * 2.6 + line * (.16 + uFound * .9));
}

vec3 stars(vec3 d, float foot) {
  vec3 c = goat(d, foot);
  vec3 ax = normalize(vec3(.35, .82, .3));
  float b = dot(d, ax);
  float band = exp(-b * b * 11.);
  float n = vnoise(d * 5. + 3.) * .5 + vnoise(d * 11.) * .3 + vnoise(d * 27.) * .2;
  float dust = smoothstep(.42, .68, vnoise(d * 6.5 + 9.) * .6 + vnoise(d * 17.) * .4) * exp(-b * b * 50.);
  c += mix(vec3(.07, .085, .13), vec3(.24, .17, .12), exp(-b * b * 40.)) * band * n * n * 1.5 * (1. - .85 * dust);
  for (int k = 0; k < 3; k++) {
    float N = 26. + float(k) * 34.;
    vec3 q = d * N, id = floor(q);
    float h = hash(id + float(k) * 17.);
    if (h < .86 - band * .3) continue;
    vec3 at = normalize(id + .25 + .5 * vec3(hash(id + 3.1), hash(id + 7.7), hash(id + 12.3)));
    float a = length(d - at), w = max(foot * .75, .0008);
    float m = pow(hash(id + 21.), 14.);
    vec3 tint = mix(vec3(1., .72, .5), vec3(.65, .8, 1.), hash(id + 33.));
    // spread thin, not brighter, when it's smaller than a pixel
    c += tint * (.05 + 6. * m) * exp(-a * a / (w * w)) * min(1., .0000016 / (w * w) + .1);
  }
  return c;
}

/** the disc: four reels of film going round. rgb is light given off, a is how much gets blocked */
vec4 film(vec3 h, float t, vec3 k, float kt, float path) {
  float r = length(h.xz), phi = atan(h.z, h.x);
  // thin hot gas between and behind the reels
  float w0 = sqrt(.5 / (r * r * r));
  float a0 = phi - w0 * t;
  float swirl = vnoise(vec3(cos(a0) * 3., r * 5., sin(a0) * 3.)) * .6 + vnoise(vec3(cos(a0) * 9., r * 17., sin(a0) * 9.)) * .4;
  float heat = pow(3.1 / r, 2.1) * smoothstep(2.75, 3.3, r) * smoothstep(14.5, 10., r);
  vec3 gas = mix(vec3(1., .3, .07), vec3(1., .72, .4), heat) * heat * (.25 + 1.5 * swirl * swirl);
  int j = -1;
  for (int i = 0; i < 4; i++) if (abs(r - RING[i].x) < RING[i].y) j = i;
  float spin = j < 0 ? w0 : RING[j].w;
  float ut = 1. / sqrt(max(.02, 1. - 1. / r - spin * spin * r * r));
  vec4 u = vec4(-h.z * spin, 0., h.x * spin, 1.) * ut;
  float g = 1. / max(1e-3, abs(dot(k, u.xyz) + kt * ut));
  if (j < 0) return vec4(shift(gas * 1.7, g), .35 + .5 * min(1., heat * 2.));
  float s = (r - RING[j].x) / RING[j].y;               // -1 inner edge, 1 outer
  float turn = fract((phi - spin * t) / 6.2831853) * RING[j].z;
  float id = floor(turn), x = fract(turn) - .5;
  float wide = 6.2831853 * RING[j].x / RING[j].z;      // one frame, along the film
  float foot = path * uPix * 1.4;
  // sprocket holes, eight to a frame
  vec2 q = vec2((fract(turn * 8.) - .5) * wide / 8., (abs(s) - .855) * RING[j].y);
  vec2 hs = vec2(wide / 8. * .27, RING[j].y * .07);
  vec2 e = abs(q) - hs + hs.y * .5;
  float hole = 1. - smoothstep(-foot * .5, foot * .5, length(max(e, 0.)) - hs.y * .5);
  hole *= smoothstep(hs.x * 3., hs.x * .7, foot);
  vec3 base = vec3(.022, .007, .003) + gas * .07;
  // edge markings, exposed at the factory
  float mark = step(.93, abs(s)) * step(.5, fract(turn * 4. + id * .37)) * step(fract(turn), .45);
  base += vec3(1., .42, .08) * mark * .5 * smoothstep(.12, .02, foot);
  vec2 uv = vec2(-x / .465, s / .72) * .5 + .5; // right way up on the side nearest you
  vec2 ed = (.5 - abs(uv - .5)) * vec2(wide * .93, RING[j].y * 1.44);
  float in_ = smoothstep(-foot * .5, foot * .5, min(ed.x, ed.y));
  bool out_ = ((uGone[j] >> uint(id)) & 1u) == 1u;
  // one that's just come loose is still there in light that left before it did
  for (int i = 0; i < 3; i++) if (uPrint[i].y > 0. && int(uPrint[i].w) == j * 64 + int(id)) out_ = t > uPrint[i].x;
  if (in_ > 0.) {
    if (out_) hole = max(hole, in_);
    else {
      int layer = (int(id) * 7 + j * 5 + int(id) / 4) % uLayers;
      float lod = log2(max(1., foot * 360. / (RING[j].y * 1.44)));
      vec3 c = textureLod(uPhotos, vec3(uv, layer), lod).rgb;
      c = c * c * .92 + .006;
      if (uHover.x == float(j) && uHover.y == id) c = c * 1.7 + .05;
      base = mix(base, c * (1. + heat * 1.1), in_);
    }
  }
  vec3 c = mix(base, gas * .5, hole);
  return vec4(shift(c, g), mix(1., .3, hole));
}

/** a loose print, wherever it was when this light left it */
vec4 print_(int i, vec3 a, vec3 b, float ta, float tb, vec3 k, float kt, float path, out float at) {
  at = 2.;
  float n = (.5 * (ta + tb) - uPrint[i].x) / ${f1(PRINT_DT)};
  if (n < 0. || n >= uPrint[i].y - 1.) return vec4(0.);
  int m = int(n); float f = n - float(m);
  vec3 c0 = texelFetch(uTracks, ivec2(m, i * 3), 0).xyz, c1 = texelFetch(uTracks, ivec2(m + 1, i * 3), 0).xyz;
  vec3 c = mix(c0, c1, f);
  vec3 U = texelFetch(uTracks, ivec2(m, i * 3 + 1), 0).xyz, V = texelFetch(uTracks, ivec2(m, i * 3 + 2), 0).xyz;
  vec3 ab = b - a; float s = clamp(dot(c - a, ab) / dot(ab, ab), 0., 1.);
  vec3 near = a + ab * s - c;
  float reach = length(U) + length(V);
  if (dot(near, near) > reach * reach) return vec4(0.);
  vec3 N = cross(U, V); float d = dot(ab, N);
  if (abs(d) < 1e-7) return vec4(0.);
  s = dot(c - a, N) / d;
  if (s < 0. || s > 1.) return vec4(0.);
  vec3 q = a + ab * s - c;
  float uu = dot(U, U), vv = dot(V, V), w = dot(U, V), qu = dot(q, U), qv = dot(q, V), dt = uu * vv - w * w;
  vec2 p = vec2(qu * vv - qv * w, qv * uu - qu * w) / dt;
  if (abs(p.x) > 1. || abs(p.y) > 1.) return vec4(0.);
  at = s;
  vec3 v = (c1 - c0) / ${f1(PRINT_DT)};
  float norm = -metric(c, vec4(v, 1.), vec4(v, 1.));
  float ut = 1. / sqrt(max(1e-3, norm));
  float g = 1. / max(1e-3, abs(dot(k, v) * ut + kt * ut));
  vec2 uv = vec2(-p.x, p.y) * .5 + .5;
  vec3 col = vec3(.8, .74, .64);
  // it's film, so the picture shows from both sides
  vec2 e = (uv - .5) / vec2(.93, .9) + .5;
  if (e.x > 0. && e.x < 1. && e.y > 0. && e.y < 1.) { col = textureLod(uPhotos, vec3(e, uPrint[i].z), log2(max(1., path * uPix * 360. / sqrt(vv) * .5))).rgb; col = col * col * 1.35 + .01; }
  return vec4(shift(col, g), 1.);
}

void main() {
  vec3 d = normalize(vec3(vQ * uLens, 1.));
  vec4 kk = -uU + d.x * uE0 + d.y * uE1 + d.z * uE2;   // time first
  float r = length(uX); vec3 n = uX / r;
  float l = (kk.x + dot(n, kk.yzw)) / r;
  float pt = -kk.x + l; vec3 p = kk.yzw + l * n, x = uX;
  float t = uT, path = 0., left = 1.; vec3 col = vec3(0.);
  bool out_ = false;
  float top = 40. * max(1., length(p));
  for (int i = 0; i < 260; i++) {
    r = length(x);
    // light can't have come from here
    if (uInside < .5 ? r < 1.004 : r < .02) break;
    if (dot(p, p) > top * top) break;
    vec4 u, u2; vec3 a, a2;
    flow(x, p, pt, u, a);
    if (r > 45. && dot(x, u.xyz) > 0.) { out_ = true; break; }
    float h = mix(.075, .2, smoothstep(5., 16., r)) * r / length(u.xyz);
    // don't step over the disc from close up
    h *= (abs(x.y) < .4 && r > 2.5 && r < 13. ? .55 : 1.);
    vec3 xm = x + u.xyz * h * .5, pm = p + a * h * .5;
    flow(xm, pm, pt, u2, a2);
    vec3 y = x + u2.xyz * h; float ty = t + u2.w * h, seg = length(y - x);
    float sd = x.y * y.y < 0. ? x.y / (x.y - y.y) : 2.;
    vec3 hit = mix(x, y, sd); float hr = length(hit.xz);
    if (hr < 2.75 || hr > 14.5) sd = 2.;
    vec4 pr = vec4(0.); float sp = 2.;
    if (uAny > .5) for (int j = 0; j < 3; j++) if (uPrint[j].y > 0.) { float s; vec4 c = print_(j, x, y, t, ty, pm, pt, path + seg * .5, s); if (s < sp) { sp = s; pr = c; } }
    for (int j = 0; j < 2; j++) {
      vec4 c = vec4(0.);
      if (sp <= 1. && sp <= sd) { c = pr; sp = 2.; }
      else if (sd <= 1.) { c = film(hit, mix(t, ty, sd), pm, pt, path + seg * sd); sd = 2.; }
      col += left * c.rgb; left *= 1. - c.a;
    }
    if (left < .012) break;
    // a breath of glow around the disc
    float fr = length(y.xz);
    if (fr > 2.6 && fr < 9. && abs(y.y) < .13 * fr) { float ht = y.y / (.045 * fr), q3 = 3. / fr; col += left * vec3(1., .36, .1) * exp(-ht * ht) * q3 * q3 * q3 * seg * .045; }
    path += seg; x = y; p += a2 * h; t = ty;
  }
  if (out_) {
    vec4 u; vec3 a; flow(x, p, pt, u, a);
    col += left * shift(stars(normalize(u.xyz), uPix * 1.2), 1. / max(.05, abs(pt)));
  }
  col *= uLight;
  o = vec4(any(isnan(col)) || any(isinf(col)) ? vec3(0.) : min(col, 40.), 1.);
}`;

export const SHOW_F = `#version 300 es
precision highp float;
in vec2 vQ;
out vec4 o;
uniform sampler2D uImg;
uniform float uTime, uGlow, uFade, uGain;
uniform vec2 uSize;
vec3 blur(float l) {
  // a tent over the mip, so the glow isn't square
  vec2 q = vQ * .5 + .5, e = exp2(l) / uSize; vec3 c = vec3(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += textureLod(uImg, q + vec2(x, y) * e * .8, l).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  return c / 16. * uGain;
}
void main() {
  vec2 q = vQ * .5 + .5;
  vec3 c = texture(uImg, q).rgb * uGain;
  c += (max(blur(3.) - .35, 0.) * .2 + max(blur(4.5) - .25, 0.) * .2 + max(blur(6.) - .12, 0.) * .22) * uGlow;
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91., vec2(12.9898, 78.233))) * 43758.5453) - .5;
  c += g * .028 * (1. - c * .6);
  o = vec4(c * uFade, 1.);
}`;

/** adds one frame to a long exposure */
export const ADD_F = `#version 300 es
precision highp float;
in vec2 vQ;
out vec4 o;
uniform sampler2D uImg;
void main() { o = vec4(texture(uImg, vQ * .5 + .5).rgb, 1.); }`;
