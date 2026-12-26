// Every shader in the world. Distances are metres; colours are linear HDR.
// The main targets keep distance-from-camera in alpha, which focus, fog and depth of field all read.
import { N, SIZE } from './terrain';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
#define SIZE ${SIZE.toFixed(1)}
#define HN ${N.toFixed(1)}
#define PI 3.14159265
`;

const HEIGHT = `
uniform sampler2D uHeight;
// Cubic B-spline from four bilinear taps
float hgt(vec2 p) {
  vec2 st = clamp((p / SIZE + 0.5) * HN - 0.5, vec2(1.0), vec2(HN - 3.0));
  vec2 i = floor(st), f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0 ) / HN, b = (i + 1.5 + w3 / g1) / HN;
  return g0.y * (g0.x * textureLod(uHeight, a, 0.0).r + g1.x * textureLod(uHeight, vec2(b.x, a.y), 0.0).r)
       + g1.y * (g0.x * textureLod(uHeight, vec2(a.x, b.y), 0.0).r + g1.x * textureLod(uHeight, b, 0.0).r);
}
float lakeR(float a) { return 152.0 + 24.0 * sin(2.0 * a + 0.6) + 13.0 * sin(3.0 * a + 2.0) + 6.0 * sin(5.0 * a); }
float roadR(float a) { return 272.0 + 22.0 * sin(2.0 * a + 0.8) + 12.0 * sin(3.0 * a + 1.5); }
float roadD(vec2 p) { return length(p) - roadR(atan(p.y, p.x)); }
`;

const NOISE = `
uniform sampler2D uNoise;
vec4 nz(vec2 p) { return texture(uNoise, p); }
vec4 nzl(vec2 p) { return textureLod(uNoise, p, 0.0); }
float hash1(float n) { return fract(sin(n) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

const SKYLUT = `
uniform sampler2D uSkyLut;
vec3 skyAt(vec3 d) {
  float e = asin(clamp(d.y, -1.0, 1.0)) / (PI * 0.5);
  return textureLod(uSkyLut, vec2(atan(d.z, d.x) / (2.0 * PI) + 0.5, 0.5 + 0.5 * sign(e) * sqrt(abs(e))), 0.0).rgb;
}
`;

const CLOUDS = `
uniform float uCloud;
float cloudDensity(vec3 rd, vec2 off) {
  if (rd.y < 0.015) return 0.0;
  vec2 p = rd.xz / (rd.y + 0.09) * 0.11 + off + vec2(uTime * 0.00022, uTime * 0.00008);
  float n = nzl(p).r * 0.5 + nzl(p * vec2(2.1, 2.9) + 0.3).g * 0.27 + nzl(p * vec2(4.9, 6.4) + 0.7).b * 0.15 + nzl(p * vec2(11.0, 15.0)).a * 0.08;
  float big = nzl(p * 0.23 + 0.11).a;
  return smoothstep(0.52, 0.8, n + (big - 0.5) * 0.55 + (uCloud - 0.5) * 0.5) * smoothstep(0.015, 0.16, rd.y);
}
`;

const LIGHT = `
uniform vec3 uCam, uKey, uKeyCol, uAmbUp, uAmbDn;
uniform float uTime, uSnow, uNight, uMist, uClipY, uShadowOn;
uniform sampler2D uFar;
uniform sampler2DShadow uShadow;
uniform mat4 uShadowVP;
uniform vec4 uLightPos[6];
uniform vec3 uLightCol[6];
uniform vec4 uBeamPos;
uniform vec3 uBeamDir, uBeamCol;

float shadowAt(vec3 P) {
  // uFar stores the height the mountain shadows reach, so anything above it is lit
  float top = texture(uFar, P.xz / SIZE + 0.5).r;
  float lit = smoothstep(-1.5, 3.5, P.y - top);
  if (uShadowOn < 0.5) return lit;
  vec3 s = (uShadowVP * vec4(P, 1.0)).xyz * 0.5 + 0.5;
  vec2 e = abs(s.xy - 0.5);
  if (max(e.x, e.y) > 0.49 || s.z > 1.0) return lit;
  float k = 0.0, px = 1.3 / 2048.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    k += texture(uShadow, vec3(s.xy + vec2(x, y) * px, s.z - 0.0009));
  k /= 9.0;
  return lit * mix(k, 1.0, smoothstep(0.4, 0.49, max(e.x, e.y)));
}

// rd points from the camera to the surface. sss lets light through leaves and grass.
vec3 shade(vec3 alb, vec3 n, vec3 P, vec3 rd, float ao, float sss) {
  float sh = shadowAt(P);
  float d = max(dot(n, uKey), 0.0);
  float through = pow(max(dot(rd, uKey), 0.0), 3.0) * 1.6 + 0.35 * max(-dot(n, uKey), 0.0);
  vec3 c = mix(uAmbDn, uAmbUp, n.y * 0.5 + 0.5) * ao;
  c += uKeyCol * sh * (d * (1.0 - 0.35 * sss) + through * sss);
  for (int i = 0; i < 6; i++) {
    vec3 l = uLightPos[i].xyz - P;
    float q = dot(l, l), R = uLightPos[i].w;
    if (q > R * R) continue;
    float w = 1.0 - q / (R * R);
    float nl = dot(n, l) / sqrt(q + 0.01);
    c += uLightCol[i] * w * w / (1.0 + q * 0.06) * max(mix(nl, 0.5, 0.35 + 0.3 * sss), 0.0);
  }
  vec3 b = P - uBeamPos.xyz;
  float bl = length(b);
  if (bl < uBeamPos.w) {
    float cone = smoothstep(0.86, 0.97, dot(b / bl, uBeamDir));
    c += uBeamCol * cone * max(dot(n, -b / bl) * 0.7 + 0.3, 0.0) * 30.0 / (12.0 + bl * bl * 0.12) * (1.0 - bl / uBeamPos.w);
  }
  return alb * c;
}

vec3 fog(vec3 col, vec3 P, vec3 rd, float dist) {
  vec3 hor = skyAt(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.6 + 0.035, rd.z)));
  // blue scatters out of the distance first
  vec3 ext = exp(-dist * vec3(0.00019, 0.00027, 0.00043) * 1.15);
  col = col * ext + hor * (1.0 - ext) * 0.92;
  // mist pooled over the lake at dawn and dusk
  if (uMist > 0.001) {
    float y0 = max(uCam.y, 0.0), y1 = max(P.y, 0.0), H = 5.5;
    float dy = y1 - y0;
    float m = abs(dy) < 0.05 ? exp(-y0 / H) : H * (exp(-y0 / H) - exp(-y1 / H)) / dy;
    float r = length(mix(uCam.xz, P.xz, 0.6));
    float a = 1.0 - exp(-m * dist * 0.0052 * uMist * (1.0 - smoothstep(230.0, 460.0, r)));
    vec3 mc = hor * 0.75 + uAmbUp * 0.35;
    col = mix(col, mc, a);
  }
  return col;
}
`;

const GROUND = `
uniform float uAutumn;
// Meadow colour at a point, shared by the ground and the grass that grows from it
vec3 meadow(vec2 p, vec4 a, vec4 b) {
  float dry = clamp(a.r * 0.9 + b.g * 0.6 - 0.35, 0.0, 1.0);
  vec3 c = mix(vec3(0.115, 0.135, 0.035), vec3(0.33, 0.235, 0.085), dry);
  c = mix(c, vec3(0.24, 0.10, 0.045), smoothstep(0.62, 0.82, b.a) * 0.45);
  return c * (0.75 + 0.5 * a.b);
}
`;

const FULL = `${HEAD}
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

// ---------------------------------------------------------------- sky
/** Single scattering: Rayleigh, Mie and ozone, into a small lookup texture */
const SKYLUT_FS = `${HEAD}
in vec2 vUv; out vec4 o;
uniform vec3 uSun;
const float RG = 6360e3, RT = 6440e3;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6), BO = vec3(0.65e-6, 1.88e-6, 0.085e-6);
const float BM = 5.0e-6;
float hit(vec3 o, vec3 d, float R) {
  float b = dot(o, d), c = dot(o, o) - R * R, h = b * b - c;
  return h < 0.0 ? -1.0 : -b + sqrt(h);
}
vec3 dens(float h) { return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0)); }
vec3 ext(vec3 d) { return BR * d.x + BM * 1.1 * d.y + BO * d.z; }
void main() {
  float az = (vUv.x - 0.5) * 2.0 * PI, v = vUv.y * 2.0 - 1.0;
  float el = sign(v) * v * v * PI * 0.5;
  el = el < 0.0 ? 0.0 : el;
  vec3 rd = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  vec3 ro = vec3(0.0, RG + 1500.0, 0.0);
  float len = hit(ro, rd, RT);
  vec3 od = vec3(0.0), sR = vec3(0.0), sM = vec3(0.0), sA = vec3(0.0);
  float prev = 0.0;
  for (int i = 0; i < 28; i++) {
    float t1 = len * pow(float(i + 1) / 28.0, 1.8), dt = t1 - prev, t = prev + dt * 0.5;
    prev = t1;
    vec3 p = ro + rd * t;
    float h = length(p) - RG;
    vec3 d = dens(h) * dt;
    od += d * 0.5;
    vec3 up = p / length(p);
    // light reaching this point, with the planet in the way after sunset
    float b = dot(p, uSun), closest = sqrt(max(dot(p, p) - b * b, 0.0));
    float vis = b > 0.0 ? 1.0 : smoothstep(RG - 3000.0, RG + 4000.0, closest);
    vec3 T = exp(-ext(od));
    if (vis > 0.0) {
      float ls = hit(p, uSun, RT) / 7.0;
      vec3 lo = vec3(0.0);
      for (int j = 0; j < 7; j++) lo += dens(max(length(p + uSun * ls * (float(j) + 0.5)) - RG, 0.0)) * ls;
      vec3 L = exp(-ext(lo)) * vis * T;
      sR += L * d.x; sM += L * d.y;
    }
    sA += T * d.x * smoothstep(-0.16, 0.25, dot(up, uSun));
    od += d * 0.5;
  }
  float mu = dot(rd, uSun), g = 0.78;
  float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float pm = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 c = 20.0 * (sR * BR * pr + sM * BM * pm + sA * BR * 0.016);
  c += vec3(0.0008, 0.0012, 0.0026) * (1.0 + 0.7 * (1.0 - sin(el)));
  o = vec4(c, 1.0);
}`;

/** For each spot, the height mountain shadows reach there */
const FAR_FS = `${HEAD}${HEIGHT}
in vec2 vUv; out vec4 o;
uniform vec3 uKey;
void main() {
  vec2 p = (vUv - 0.5) * SIZE;
  vec2 d = normalize(uKey.xz + 1e-5);
  float slope = max(uKey.y, 0.0) / max(length(uKey.xz), 1e-3), top = -100.0;
  for (int i = 1; i <= 110; i++) {
    float t = 5.0 + 1700.0 * pow(float(i) / 110.0, 1.7);
    vec2 q = p + d * t;
    if (abs(q.x) > SIZE * 0.5 || abs(q.y) > SIZE * 0.5) break;
    top = max(top, textureLod(uHeight, q / SIZE + 0.5, 0.0).r - t * slope);
  }
  o = vec4(top, 0.0, 0.0, 1.0);
}`;

const SKY_VS = `${HEAD}
layout(location=0) in vec2 aPos;
uniform mat4 uInvVP;
out vec3 vDir;
void main() { vec4 a = uInvVP * vec4(aPos, 1.0, 1.0); vDir = a.xyz / a.w; gl_Position = vec4(aPos, 1.0, 1.0); }`;

const SKY_FS = `${HEAD}${NOISE}${SKYLUT}
uniform float uTime, uNight, uSnow;
${CLOUDS}
in vec3 vDir; out vec4 o;
uniform vec3 uSun, uSunCol, uMoon, uCloudCol, uCloudAmb;
uniform mat3 uStars;
uniform float uGain;
float ridge(float az, float k, float s) {
  float x = az * k + s;
  return nzl(vec2(x, s)).r * 0.55 + nzl(vec2(x * 2.7, s + 0.4)).g * 0.27 + nzl(vec2(x * 7.3, s + 0.7)).b * 0.12;
}
void main() {
  vec3 rd = normalize(vDir);
  vec3 c = skyAt(rd);
  // Milky Way
  if (uNight > 0.01 && rd.y > -0.05) {
    vec3 e = transpose(uStars) * rd;
    vec3 pole = vec3(-0.868, -0.198, 0.456);
    float b = dot(e, pole);
    vec3 q = normalize(cross(pole, vec3(0.0, 0.0, 1.0)));
    float l = atan(dot(e, cross(pole, q)), dot(e, q)) / 6.2832;
    float n = nzl(vec2(l * 3.0, b * 0.9)).r * 0.5 + nzl(vec2(l * 8.0, b * 2.4 + 0.3)).g * 0.3 + nzl(vec2(l * 19.0, b * 6.0)).b * 0.2;
    float band = exp(-b * b * 26.0), dust = smoothstep(0.42, 0.62, n) * exp(-b * b * 160.0);
    c += (vec3(0.0042, 0.0043, 0.0056) * band * (0.35 + 1.5 * n * n) * (1.0 - 0.75 * dust)) * uNight * smoothstep(-0.02, 0.25, rd.y) * (0.7 + 0.3 * uGain);
  }
  float mu = dot(rd, uSun);
  float disc = smoothstep(0.99996, 0.999985, mu);
  c += uSunCol * (disc * 260.0 + 0.9 * pow(max(mu, 0.0), 900.0));
  float m = dot(rd, uMoon);
  if (m > 0.9998 && uNight > 0.0) {
    vec3 t = (rd - uMoon * m) * 62.0;
    float mr = smoothstep(1.02, 0.96, length(t));
    c = mix(c, vec3(0.55, 0.53, 0.48) * (0.55 + 0.6 * nzl(t.xy * 0.11 + t.z * 0.13).r) * uNight * 0.55, mr);
  }
  c += vec3(0.01, 0.011, 0.013) * uNight * pow(max(m, 0.0), 700.0);
  // Clouds, lit from below long after the ground has gone dark
  float d = cloudDensity(rd, vec2(0.0));
  if (d > 0.001) {
    vec2 s = normalize(uSun.xz + 1e-4) * 0.016;
    float toward = cloudDensity(rd, s);
    float edge = clamp(0.55 + (d - toward) * 1.7, 0.08, 1.5) * (1.0 - 0.45 * d);
    vec3 cc = uCloudCol * edge * (1.0 + 2.5 * pow(max(mu, 0.0), 10.0)) + uCloudAmb * (1.0 - 0.35 * d);
    c = mix(c, cc, d * 0.88);
  }
  // Far ranges past the edge of the map
  float az = atan(rd.z, rd.x) / 6.2832, el = rd.y;
  vec3 hor = skyAt(normalize(vec3(rd.x, 0.05, rd.z)));
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float h = 0.075 - fi * 0.016 + (ridge(az, 5.0 + fi * 2.0, fi * 0.37 + 0.13) - 0.45) * (0.15 - fi * 0.025);
    vec3 rc = hor * (0.72 - fi * 0.17) + uCloudAmb * 0.03;
    c = mix(c, rc, smoothstep(0.0012, -0.0012, el - h));
  }
  o = vec4(min(c, vec3(400.0)), 9999.0);
}`;

const STAR_VS = `${HEAD}${NOISE}
layout(location=0) in vec4 aStar;
layout(location=1) in vec3 aTint;
uniform mat4 uVP; uniform mat3 uStars; uniform vec3 uCam; uniform float uTime, uNight, uPx, uGain;
${CLOUDS}
out vec3 vCol;
void main() {
  vec3 d = uStars * aStar.xyz;
  gl_Position = uVP * vec4(uCam + d * 5000.0, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
  float tw = 0.75 + 0.25 * sin(uTime * (3.0 + fract(aStar.x * 91.0) * 5.0) + aStar.y * 300.0);
  float vis = smoothstep(0.0, 0.14, d.y) * (1.0 - cloudDensity(d, vec2(0.0))) * uNight;
  gl_PointSize = uPx * (1.5 + min(aStar.w, 6.0) * 0.42);
  vCol = aTint * aStar.w * tw * vis * uGain;
  if (vis < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const STAR_FS = `${HEAD}
in vec3 vCol; out vec4 o;
void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; o = vec4(vCol * exp(-dot(q, q) * 3.2) * 0.075, 0.0); }`;

// ---------------------------------------------------------------- terrain
const TERRAIN_VS = `${HEAD}${HEIGHT}
layout(location=0) in vec2 aPos;
uniform mat4 uVP;
uniform vec4 uGrid; // origin.xy, spacing, half cells
uniform vec3 uCam;
out vec3 vP;
void main() {
  vec2 w = uGrid.xy + aPos * uGrid.z;
  float reach = uGrid.z * uGrid.w;
  float d = max(abs(w.x - uCam.x), abs(w.y - uCam.z)) / reach;
  float m = clamp((d - 0.72) / 0.2, 0.0, 1.0);
  w -= fract(aPos * 0.5) * 2.0 * uGrid.z * m;
  w = clamp(w, vec2(-SIZE * 0.497), vec2(SIZE * 0.497));
  vP = vec3(w.x, hgt(w), w.y);
  gl_Position = uVP * vec4(vP, 1.0);
}`;

const TERRAIN_FS = `${HEAD}${HEIGHT}${NOISE}${SKYLUT}${LIGHT}${GROUND}
in vec3 vP; out vec4 o;
uniform vec4 uHole;
uniform sampler2D uSurface;
uniform vec3 uLetter; uniform vec2 uLetterN;
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float letterJ(vec2 p) { // about 40 tall
  float d = box(p - vec2(6.0, 5.0), vec2(3.6, 15.0));
  d = min(d, box(p - vec2(4.0, 17.5), vec2(11.0, 2.9)));
  vec2 q = p - vec2(-1.6, -9.0);
  float ring = abs(length(q) - 7.6) - 3.6;
  d = min(d, max(ring, q.y));
  return min(d, box(p - vec2(-9.2, -7.4), vec2(3.6, 2.0)));
}
void main() {
  if (abs(vP.x - uHole.x) < uHole.z && abs(vP.z - uHole.y) < uHole.z) discard;
  if (vP.y < uClipY) discard;
  vec2 p = vP.xz;
  vec3 v = vP - uCam;
  float dist = length(v);
  vec3 rd = v / dist;
  vec4 s = texture(uSurface, p / SIZE + 0.5);
  vec3 n = vec3(s.r * 255.0 - 128.0, 0.0, s.g * 255.0 - 128.0) / 127.0;
  n.y = sqrt(max(0.02, 1.0 - n.x * n.x - n.z * n.z));
  float ao = s.b, flow = s.a, y = vP.y;

  vec4 a = nz(p / 41.0), b = nz(p / 163.0 + 0.37), f = nz(p / 5.3), m = nz(p / 1.15);
  vec4 cl = nz(vec2(p.x + p.y, y * 1.6) / 23.0), cs = nz(vec2(p.x - p.y * 0.7, y * 2.2) / 6.0);
  float near = 1.0 - smoothstep(12.0, 70.0, dist), mid = 1.0 - smoothstep(60.0, 420.0, dist);
  // small bumps the heightmap is too coarse to hold
  float steep = 1.0 - n.y;
  vec2 bump = (f.rg - 0.5) * 0.35 * mid + (m.gb - 0.5) * 0.35 * near;
  vec3 nb = normalize(n + vec3(bump.x, 0.0, bump.y) * (0.45 + steep * 1.6) + vec3(cl.r - 0.5, cl.g - 0.5, cl.b - 0.5) * steep * 1.1);

  float rock = smoothstep(0.2, 0.36, steep + (a.a - 0.5) * 0.16 + (f.r - 0.5) * 0.08);
  vec3 g = meadow(p, a, b);
  g = mix(g, vec3(0.085, 0.10, 0.035), smoothstep(120.0, 260.0, y) * 0.35);
  g *= (0.8 + 0.4 * f.b) * (1.0 - 0.3 * near * (1.0 - uSnow));
  float strata = nz(vec2(y / 34.0 + cl.a * 0.25, 0.3)).r;
  vec3 r = mix(vec3(0.17, 0.145, 0.13), vec3(0.34, 0.28, 0.235), strata) * (0.55 + 0.9 * cs.r) ;
  r = mix(r, vec3(0.27, 0.16, 0.11), smoothstep(0.55, 0.75, cl.b) * 0.5);
  vec3 col = mix(g, r, rock);
  // gravel washed down the gullies
  col = mix(col, vec3(0.29, 0.255, 0.22) * (0.6 + 0.8 * f.g), smoothstep(0.62, 0.95, flow) * (1.0 - rock) * smoothstep(12.0, 60.0, y) * 0.65);
  float sss = 0.0;

  // shore: pebbles, then wet stones
  float shore = 1.0 - smoothstep(0.35, 1.25, y + (f.r - 0.5) * 0.9);
  vec3 peb = mix(vec3(0.17, 0.155, 0.14), vec3(0.36, 0.33, 0.30), m.r) * (0.6 + 0.8 * f.a);
  peb *= 0.55 + 0.45 * smoothstep(0.02, 0.35, y);
  col = mix(col, peb, shore);

  // road
  float rdist = abs(roadD(p));
  float track = min(abs(rdist - 1.15), 9.0);
  float road = 1.0 - smoothstep(2.7, 4.2, rdist + (a.b - 0.5) * 2.0 + (f.b - 0.5));
  vec3 dirt = mix(vec3(0.235, 0.18, 0.13), vec3(0.33, 0.265, 0.2), m.r * 0.6 + f.r * 0.4);
  dirt = mix(dirt, g, (1.0 - smoothstep(0.0, 0.45, 0.45 - abs(rdist)) ) * 0.0 + smoothstep(0.75, 0.2, rdist) * 0.55);
  dirt *= 0.82 + 0.18 * smoothstep(0.1, 0.6, track);
  col = mix(col, dirt, road);

  // snow: high, flat and sheltered places first; everywhere in winter
  float line = mix(265.0, -30.0, uSnow) + (a.r - 0.5) * 90.0 + (b.g - 0.5) * 80.0 - n.z * -35.0;
  float sn = smoothstep(-14.0, 30.0, y - line) * smoothstep(0.52, 0.30, steep + (cl.r - 0.5) * 0.22);
  sn *= 1.0 - road * 0.62 * smoothstep(0.35, 0.6, f.r + 0.12);
  sn *= smoothstep(0.12, 0.6, y);
  sn *= 1.0 - (1.0 - smoothstep(0.35, 0.62, m.g * 0.5 + f.g * 0.6)) * near * 0.35;
  col = mix(col, vec3(0.80, 0.84, 0.90), sn);
  nb = normalize(mix(nb, n + vec3(f.r - 0.5, 0.0, f.g - 0.5) * 0.12, sn * 0.75));

  // the letter on the hill, whitewashed rocks like every town in Utah
  vec2 q = vec2(dot(p - uLetter.xz, vec2(uLetterN.y, -uLetterN.x)), y - uLetter.y);
  if (abs(q.x) < 40.0 && abs(q.y) < 40.0 && dot(p - uLetter.xz, -uLetterN) > -160.0) {
    float d = letterJ(q) + (f.r - 0.5) * 1.6 + (m.r - 0.5) * 0.8;
    float ink = 1.0 - smoothstep(-0.4, 0.5, d);
    float rim = (1.0 - smoothstep(1.2, 2.6, d)) * (1.0 - ink) * (1.0 - uSnow);
    col = mix(col, vec3(0.06, 0.055, 0.05), rim * 0.75);
    col = mix(col, mix(vec3(0.86, 0.85, 0.82), vec3(0.42, 0.028, 0.012), uSnow), ink * (0.86 + 0.14 * m.g));
  }

  float wet = 1.0 - smoothstep(0.0, 0.25, y);
  vec3 c = shade(col, nb, vP, rd, ao, sss);
  // snow and wet stones catch the sky
  float fr = pow(1.0 - max(dot(-rd, nb), 0.0), 5.0);
  c += skyAt(reflect(rd, nb)) * fr * (0.12 * sn + 0.3 * wet) * ao;
  float gl = pow(max(dot(reflect(rd, normalize(nb + (m.rgb - 0.5) * 0.9)), uKey), 0.0), 220.0) * sn * near;
  c += uKeyCol * gl * 3.0 * shadowAt(vP);
  o = vec4(fog(c, vP, rd, dist), dist);
}`;

// ---------------------------------------------------------------- water
const WATER_VS = `${HEAD}
layout(location=0) in vec2 aPos;
uniform mat4 uVP;
out vec3 vP;
void main() { vP = vec3(aPos.x * 235.0, 0.0, aPos.y * 235.0); gl_Position = uVP * vec4(vP, 1.0); }`;
const WATER_FS = `${HEAD}${HEIGHT}${NOISE}${SKYLUT}${LIGHT}
in vec3 vP; out vec4 o;
uniform sampler2D uRefl; uniform vec2 uRes;
void main() {
  vec3 v = vP - uCam; float dist = length(v); vec3 rd = v / dist;
  vec2 p = vP.xz; float depth = -hgt(p);
  if (depth < -0.02) discard;
  float gust = smoothstep(0.42, 0.72, nz(p / 260.0 + uTime * vec2(0.0016, 0.0007)).r);
  float t = uTime;
  vec2 w = (nz(p / 7.0 + t * vec2(0.018, 0.011)).rg - 0.5)
         + (nz(p / 2.3 + t * vec2(-0.034, 0.026)).gb - 0.5) * 0.6
         + (nz(p / 23.0 + t * vec2(0.006, -0.009)).rg - 0.5) * 1.2;
  float calm = mix(0.006, 0.05, gust) * mix(0.35, 1.0, smoothstep(0.0, 1.5, depth));
  // rings where fish rise
  for (int i = 0; i < 3; i++) {
    float cyc = t / 7.0 + float(i) * 0.37, id = floor(cyc), age = fract(cyc) * 7.0;
    vec2 c0 = (vec2(hash1(id * 3.1 + float(i)), hash1(id * 7.7 + float(i) * 2.0)) - 0.5) * 190.0 + vec2(20.0, 60.0);
    float r = length(p - c0), x = r - age * 1.1;
    w += (p - c0) / max(r, 0.1) * sin(x * 9.0) * exp(-x * x * 2.2) * exp(-age * 0.7) * 1.8;
  }
  vec3 n = normalize(vec3(w.x * calm * 2.0, 1.0, w.y * calm * 2.0));
  float fr = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 dis = n.xz * vec2(0.35, 1.1) * mix(1.0, 0.3, smoothstep(5.0, 150.0, dist)) ;
  vec3 refl = texture(uRefl, clamp(uv + dis, 0.002, 0.998)).rgb;
  // looking down: stones, then green, then nothing
  vec2 rp = p + rd.xz * depth * 0.6 + n.xz * depth;
  vec3 bed = mix(vec3(0.12, 0.11, 0.085), vec3(0.3, 0.27, 0.22), nz(rp / 1.6).r) * (0.5 + nz(rp / 5.0).g);
  float caus = pow(1.0 - abs(nz(rp / 3.1 + t * 0.02).r - nz(rp / 2.7 - t * 0.017).g) , 14.0);
  bed = shade(bed, vec3(0.0, 1.0, 0.0), vP, rd, 1.0, 0.0) * (1.0 + caus * 0.8);
  vec3 trans = exp(-depth * vec3(0.95, 0.42, 0.5) * 1.6);
  vec3 body = vec3(0.012, 0.045, 0.05) * (uAmbUp + uKeyCol * max(uKey.y, 0.0) * 0.6);
  vec3 c = mix(body, bed, trans);
  c = mix(c, refl, fr);
  vec3 h = normalize(uKey - rd);
  float sp = pow(max(dot(normalize(n + vec3(w.x, 0.0, w.y) * 0.03), h), 0.0), 900.0);
  c += uKeyCol * sp * 14.0 * shadowAt(vP);
  // thin wet edge
  c = mix(c, refl * 0.4 + bed * 0.6, (1.0 - smoothstep(0.0, 0.05, depth)) * 0.6);
  o = vec4(fog(c, vP, rd, dist), dist);
}`;

// ---------------------------------------------------------------- trees and rocks
const TREE_VS = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aMat; // uv, part (0 bark, 1 needles, 2 leaf card, 3 rock), ao
layout(location=3) in vec4 iA;   // position, scale
layout(location=4) in vec2 iB;   // rotation, tint
uniform mat4 uVP; uniform float uTime, uWind;
out vec3 vP, vN; out vec4 vM; out vec2 vT;
void main() {
  float c = cos(iB.x), s = sin(iB.x);
  mat3 R = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  float wide = aMat.z > 2.5 ? 0.8 + 0.6 * iB.y : 0.85 + 0.35 * fract(iB.y * 7.0);
  vec3 p = R * (aPos * vec3(wide, 1.0, wide)) * iA.w;
  if (aMat.z < 2.5) {
    float h = aPos.y * aPos.y * iA.w * 0.016 * uWind;
    float ph = uTime * 0.9 + iA.x * 0.07 + iA.z * 0.05;
    p.x += h * (sin(ph) + 0.5 * sin(ph * 2.3 + 1.0)); p.z += h * 0.6 * cos(ph * 0.8);
    if (aMat.z > 1.5) p += vec3(sin(uTime * 4.0 + aPos.x * 31.0 + iA.x), sin(uTime * 5.1 + aPos.z * 27.0), cos(uTime * 4.4 + aPos.y * 35.0)) * 0.05 * uWind;
  }
  vP = iA.xyz + p; vN = R * aNor; vM = aMat; vT = vec2(iB.y, aPos.y);
  gl_Position = uVP * vec4(vP, 1.0);
}`;
const TREE_CUT = `
bool leafGone(vec4 m, vec2 t, float keep) {
  if (m.z < 1.5 || m.z > 2.5) return false;
  vec2 g = m.xy * 3.4, i = floor(g), q = fract(g) - 0.5;
  float r = hash2(i + floor(m.w * 91.0) + t.x * 17.0);
  q += (vec2(r, fract(r * 7.3)) - 0.5) * 0.4;
  return length(q * vec2(1.0, 1.25)) > 0.44 || r > keep;
}`;
const TREE_FS = `${HEAD}${NOISE}${SKYLUT}${LIGHT}${TREE_CUT}
uniform float uAutumn;
in vec3 vP, vN; in vec4 vM; in vec2 vT; out vec4 o;
void main() {
  if (vP.y < uClipY) discard;
  if (leafGone(vM, vT, mix(0.97, 0.13, uSnow))) discard;
  vec3 v = vP - uCam; float dist = length(v); vec3 rd = v / dist;
  vec3 n = normalize(vN);
  vec3 col; float sss = 0.0, ao = vM.w;
  if (vM.z < 0.5) { // aspen bark
    float mk = nz(vec2(atan(vN.z, vN.x) * 0.35 + vT.x, vP.y * 0.55)).r * 0.6 + nz(vec2(vN.x * 0.3, vP.y * 1.9 + vT.x)).g * 0.4;
    col = mix(vec3(0.60, 0.57, 0.49), vec3(0.05, 0.045, 0.04), smoothstep(0.6, 0.68, mk));
    col = mix(col, vec3(0.13, 0.095, 0.07), step(1.5, vM.x));
  } else if (vM.z < 1.5) { // needles
    col = mix(vec3(0.022, 0.045, 0.022), vec3(0.055, 0.075, 0.028), vT.x) * (0.55 + 0.75 * nz(vP.xz * 0.6 + vP.y * 0.4).r);
    sss = 0.22;
    float s = uSnow * smoothstep(0.15, 0.7, abs(n.y) + (nz(vP.xz * 0.45 + vP.y * 0.2).g - 0.5) * 0.9);
    col = mix(col, vec3(0.72, 0.77, 0.84), s * 0.85);
  } else if (vM.z < 2.5) { // aspen leaves
    vec3 gold = mix(vec3(0.62, 0.34, 0.02), vec3(0.62, 0.17, 0.02), smoothstep(0.55, 1.0, vT.x));
    gold = mix(gold, vec3(0.30, 0.30, 0.03), smoothstep(0.28, 0.0, vT.x) * 0.8);
    col = gold * (0.65 + 0.6 * hash2(floor(vM.xy * 3.4) + vM.w)); sss = 0.75;
    col = mix(col, col * vec3(0.55, 0.45, 0.4), uSnow);
  } else { // rock
    vec4 t = nz(vP.xz * 0.21 + vP.y * 0.13), u = nz(vP.zy * 0.9);
    col = mix(vec3(0.13, 0.12, 0.11), vec3(0.32, 0.29, 0.26), t.r) * (0.6 + 0.7 * u.g);
    col = mix(col, vec3(0.28, 0.27, 0.10), smoothstep(0.62, 0.75, t.b) * 0.5 * step(0.3, n.y));
    n = normalize(n + (u.rgb - 0.5) * 0.5);
    col *= 0.5 + 0.5 * smoothstep(0.0, 0.3, vP.y);
    col = mix(col, vec3(0.78, 0.82, 0.88), uSnow * smoothstep(0.35, 0.7, n.y) * smoothstep(0.3, 0.6, vP.y));
  }
  if (vM.z > 0.5 && vM.z < 2.5 && dot(n, rd) > 0.35) n = -n;
  vec3 c = shade(col, n, vP, rd, ao, sss);
  o = vec4(fog(c, vP, rd, dist), dist);
}`;
const TREE_SHADOW_FS = `${HEAD}${NOISE}${TREE_CUT}
uniform float uSnow;
in vec3 vP, vN; in vec4 vM; in vec2 vT;
void main() { if (leafGone(vM, vT, mix(0.97, 0.13, uSnow))) discard; }`;

// ---------------------------------------------------------------- grass
const GRASS_VS = `${HEAD}${HEIGHT}${NOISE}${GROUND}
layout(location=0) in vec2 aPos; // side, height 0..1
uniform mat4 uVP; uniform vec3 uCam; uniform float uTime, uWind, uSnow, uTile, uCount;
uniform sampler2D uSurface; uniform vec4 uSites[5];
out vec3 vP, vN, vC; out float vH;
void main() {
  float id = float(gl_InstanceID);
  vec2 h = vec2(fract(id * 0.754877666), fract(id * 0.569840296));
  vec2 p = (h - 0.5) * uTile;
  p += uTile * floor((uCam.xz - p) / uTile + 0.5);
  float r1 = hash1(id * 1.37), r2 = hash1(id * 2.11 + 4.0), r3 = hash1(id * 0.73 + 9.0);
  p += (vec2(r1, r2) - 0.5) * 0.35;
  vec4 a = nzl(p / 41.0), b = nzl(p / 163.0 + 0.37), f = nzl(p / 5.3);
  float y = hgt(p), d = distance(p, uCam.xz) / (uTile * 0.5);
  vec2 s = textureLod(uSurface, p / SIZE + 0.5, 0.0).rg * 255.0 / 127.0 - 128.0 / 127.0;
  float ok = step(0.55, y + (f.r - 0.5) * 0.9) * step(dot(s, s), 0.42) * step(3.0, abs(roadD(p)) + (f.b - 0.5) * 1.5);
  for (int i = 0; i < 5; i++) ok *= step(uSites[i].z, distance(p, uSites[i].xy) + f.g * 1.5);
  ok *= step(r3, 1.0 - smoothstep(0.55, 1.0, d));
  ok *= step(uSnow * mix(0.95, 0.35, smoothstep(0.45, 0.65, a.g)), r1);
  float reed = smoothstep(1.7, 0.7, y) * step(0.55, a.g + 0.12);
  float H = mix(0.16, 0.62, f.a * 0.6 + a.a * 0.4) * (0.55 + 0.9 * r2) * (1.0 + reed * 1.4) * mix(1.0, 0.72, uSnow);
  float w = mix(0.0095, 0.0055, uSnow) * (1.0 + d * 3.0) * (1.0 - aPos.y * 0.85);
  float ang = r1 * 6.2832; vec2 dir = vec2(cos(ang), sin(ang));
  float gust = nzl(p / 34.0 - uTime * vec2(0.055, 0.02)).r;
  vec2 bend = dir * (0.15 + 0.4 * r3) + vec2(1.0, 0.35) * uWind * (gust - 0.25) * 0.9;
  bend += vec2(sin(uTime * 3.1 + id), cos(uTime * 2.7 + id)) * 0.035 * uWind;
  // blades step aside for whoever is walking through
  vec2 away = p - uCam.xz; float al = length(away);
  bend += away / max(al, 0.05) * smoothstep(0.9, 0.15, al) * 0.9;
  float t = aPos.y;
  vec3 q = vec3(p.x, y - 0.02, p.y);
  q.xz += vec2(-dir.y, dir.x) * aPos.x * w + bend * t * t * H;
  q.y += H * t * (1.0 - 0.35 * dot(bend, bend) * t);
  vP = q; vH = t;
  vN = normalize(vec3(dir.x * 0.35, 1.0, dir.y * 0.35));
  vC = meadow(p, a, b) * mix(0.6, 2.0, t) * (0.7 + 0.6 * r2);
  vC = mix(vC, vec3(0.42, 0.32, 0.16), step(0.86, r3) * smoothstep(0.6, 1.0, t));
  vC = mix(vC, vec3(0.46, 0.36, 0.22) * mix(0.8, 1.3, t), uSnow * 0.75);
  gl_Position = uVP * vec4(q, 1.0);
  if (ok < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const GRASS_FS = `${HEAD}${SKYLUT}${LIGHT}
in vec3 vP, vN, vC; in float vH; out vec4 o;
void main() {
  vec3 v = vP - uCam; float dist = length(v); vec3 rd = v / dist;
  o = vec4(fog(shade(vC, normalize(vN), vP, rd, 0.7 + 0.3 * vH, 0.55 * vH), vP, rd, dist), dist);
}`;

// ---------------------------------------------------------------- built things
const MESH_VS = `${HEAD}
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec4 aCol;
uniform mat4 uVP, uModel;
out vec3 vP, vN, vL; out vec4 vC;
void main() { vec4 w = uModel * vec4(aPos, 1.0); vP = w.xyz; vL = aPos; vN = mat3(uModel) * aNor; vC = aCol; gl_Position = uVP * w; }`;
const MESH_FS = `${HEAD}${NOISE}${SKYLUT}${LIGHT}
in vec3 vP, vN, vL; in vec4 vC; out vec4 o;
uniform float uEmis[8]; uniform float uSnowy;
void main() {
  if (vP.y < uClipY) discard;
  vec3 v = vP - uCam; float dist = length(v); vec3 rd = v / dist;
  vec3 n = normalize(vN); if (dot(n, rd) > 0.0) n = -n;
  int k = int(vC.a + 0.5);
  vec3 col = vC.rgb;
  if (k == 0) col *= 0.72 + 0.5 * nz(vec2(vL.x + vL.z, vL.y * 5.0) * 0.32).r;
  col = mix(col, vec3(0.8, 0.84, 0.9), uSnow * uSnowy * smoothstep(0.55, 0.8, vN.y) * float(k == 0));
  vec3 c = shade(col, n, vP, rd, 1.0, (k == 3 || k == 4) ? 0.6 : 0.0);
  float e = uEmis[k];
  if (k == 3) e *= smoothstep(9.0, -4.0, vL.y) * 0.8 + 0.2;
  c += vC.rgb * e;
  o = vec4(fog(c, vP, rd, dist), dist);
}`;
const TEX_VS = `${HEAD}
layout(location=0) in vec2 aPos;
uniform mat4 uVP; uniform vec3 uO, uX, uY;
out vec3 vP; out vec2 vUv;
void main() { vP = uO + uX * aPos.x + uY * aPos.y; vUv = aPos * 0.5 + 0.5; gl_Position = uVP * vec4(vP, 1.0); }`;
const TEX_FS = `${HEAD}${SKYLUT}${LIGHT}
in vec3 vP; in vec2 vUv; out vec4 o;
uniform sampler2D uTexA, uTexB; uniform float uMix, uGlow; uniform vec3 uX, uY; uniform vec4 uFit;
vec3 pic(sampler2D t, float asp) {
  vec2 q = vUv - 0.5; float s = length(uX) / length(uY);
  q *= asp > s ? vec2(s / asp, 1.0) : vec2(1.0, asp / s); // fill the screen, crop the rest
  return texture(t, vec2(q.x + 0.5, 0.5 - q.y)).rgb;
}
void main() {
  if (vP.y < uClipY) discard;
  vec3 v = vP - uCam; float dist = length(v); vec3 rd = v / dist;
  vec3 n = normalize(cross(uX, uY)); bool back = dot(n, rd) > 0.0; if (back) n = -n;
  vec3 img = mix(pic(uTexA, uFit.x), pic(uTexB, uFit.y), uMix);
  vec3 c = back ? shade(vec3(0.12), n, vP, rd, 1.0, 0.0) : shade(mix(img, vec3(0.75), uFit.z), n, vP, rd, 1.0, 0.0) + img * uGlow;
  o = vec4(fog(c, vP, rd, dist), dist);
}`;
const BEAM_VS = `${HEAD}
layout(location=0) in vec4 aPos;
uniform mat4 uVP; out vec3 vP; out float vT;
void main() { vP = aPos.xyz; vT = aPos.w; gl_Position = uVP * vec4(vP, 1.0); }`;
const BEAM_FS = `${HEAD}${NOISE}
in vec3 vP; in float vT; out vec4 o; uniform vec3 uCol; uniform float uTime;
void main() { float d = nz(vP.xy * 0.05 + uTime * 0.01).r * nz(vP.zy * 0.11 - uTime * 0.013).g;
  o = vec4(uCol * (0.25 + 2.4 * d) * pow(max(1.0 - vT, 0.0), 1.6), 0.0); }`;

// ---------------------------------------------------------------- lights, embers, fireflies, snow
const GLOW_VS = `${HEAD}${HEIGHT}
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol; layout(location=2) in vec3 aMisc; // kind, phase, traits
uniform mat4 uVP, uModel; uniform vec3 uCam; uniform float uTime, uNight, uScale, uSnowing, uSmoke, uTrait, uClipY, uGain, uFlies;
out vec3 vC; out float vK;
void main() {
  vec3 p = aPos, c = aCol.rgb; float size = aCol.a; vK = aMisc.x; float ph = aMisc.y;
  if (aMisc.x < 0.5) { p = (uModel * vec4(p, 1.0)).xyz; c *= uNight * uGain; }
  else if (aMisc.x < 1.5) { // fireflies near the water
    p += vec3(sin(uTime * 0.31 + ph * 40.0), sin(uTime * 0.53 + ph * 77.0) * 0.5, cos(uTime * 0.27 + ph * 23.0)) * 2.6;
    p.y = max(hgt(p.xz), 0.0) + 0.5 + aPos.y + 0.5 * sin(uTime * 0.6 + ph * 9.0);
    c *= pow(max(0.0, sin(uTime * 1.3 + ph * 60.0)), 7.0) * uNight * uFlies;
  } else if (aMisc.x < 2.5) { // snowfall wraps around the viewer
    vec3 L = vec3(36.0, 22.0, 36.0);
    p = aPos * L + vec3(sin(uTime * 0.7 + ph * 50.0) * 0.6 + uTime * 0.5, -uTime * (0.9 + ph * 0.5), cos(uTime * 0.6 + ph * 31.0) * 0.6);
    p += L * floor((uCam - p) / L + 0.5);
    c *= uSnowing * step(0.0, p.y);
  } else if (aMisc.x < 3.5) { // chimney smoke
    float a = fract(uTime * 0.05 + ph);
    p += vec3(a * a * 9.0 + sin(a * 9.0 + ph * 20.0) * a, a * 15.0, a * 3.0); size *= 0.6 + a * 5.0;
    c *= (1.0 - a) * smoothstep(0.0, 0.1, a) * uSmoke;
  } else { // species on the tree; the ones sharing a trait wake up together
    float has = mod(floor(aMisc.z / exp2(uTrait)), 2.0);
    float pulse = 0.6 + 0.4 * sin(uTime * 2.0 + ph * 6.28);
    c *= mix(0.10, 3.0 * pulse, has) * uNight * uGain; size *= mix(0.75, 1.5, has);
  }
  gl_Position = uVP * vec4(p, 1.0);
  float d = max(gl_Position.w, 0.05), px = uScale * size / d;
  gl_PointSize = clamp(px, 1.6, 220.0);
  if (px < 1.6) c *= max(px * px / 2.56, 0.02);
  if (p.y < uClipY || d < 0.3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vC = c;
}`;
const GLOW_FS = `${HEAD}
in vec3 vC; in float vK; out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = dot(q, q);
  if (r > 1.0) discard;
  float a = vK > 1.5 && vK < 2.5 ? smoothstep(1.0, 0.1, r) : vK > 2.5 && vK < 3.5 ? (1.0 - r) * (1.0 - r) : exp(-r * 26.0) * 4.0 + exp(-r * 5.0) * 0.28 * (1.0 - r);
  o = vec4(vC * a, 0.0);
}`;

// ---------------------------------------------------------------- the darkroom
const COPY_FS = `${HEAD} in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uMul; void main() { o = textureLod(uTex, vUv, 0.0) * uMul; }`;
const DOWN_FS = `${HEAD}
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 d) { vec3 c = texture(uTex, vUv + d * uTexel).rgb; if (!(c.r + c.g + c.b < 1e7)) c = vec3(0.0); return uFirst > 0.0 ? c / (1.0 + max(c.r, max(c.g, c.b)) * uFirst * 0.02) : c; }
void main() { o = vec4(s(vec2(0.0)) * 0.25 + (s(vec2(-1.0, -1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, 1.0))) * 0.125
  + (s(vec2(-2.0, 0.0)) + s(vec2(2.0, 0.0)) + s(vec2(0.0, -2.0)) + s(vec2(0.0, 2.0))) * 0.0625, 1.0); }`;
const UP_FS = `${HEAD}
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uMul;
void main() { vec3 c = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture(uTex, vUv + vec2(x, y) * uTexel).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
  o = vec4(c / 16.0 * uMul, 1.0); }`;
/** One pixel the CPU can read: average log brightness, and distance under the focus point */
const METER_FS = `${HEAD}
uniform sampler2D uTex, uScene; uniform vec2 uAf; out vec4 o;
void main() {
  float s = 0.0, w = 0.0;
  for (int y = 0; y < 9; y++) for (int x = 0; x < 13; x++) {
    vec2 u = (vec2(x, y) + 0.5) / vec2(13.0, 9.0);
    vec3 c = textureLod(uTex, u, 0.0).rgb; float k = 1.4 - length(u - vec2(0.5, 0.45));
    s += log(max(dot(c / 3.19, vec3(0.2126, 0.7152, 0.0722)), 1e-5)) * k; w += k;
  }
  float d = 1e5; vec2 px = 4.0 / vec2(textureSize(uScene, 0));
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) d = min(d, textureLod(uScene, uAf + vec2(x, y) * px, 0.0).a);
  o = vec4(s / w, d, 0.0, 1.0);
}`;
/** Live preview of depth of field. The photograph itself doesn't use this: it samples the lens for real. */
const DOF_FS = `${HEAD}
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uRes; uniform float uFocus, uAper;
float coc(float d) { return clamp(uAper * abs(d - uFocus) / max(d, 0.1), 0.0, 26.0); }
void main() {
  vec4 c = textureLod(uTex, vUv, 0.0);
  float me = coc(c.a), w = 1.0; vec3 s = c.rgb; float a = hash(gl_FragCoord.xy) * 6.28;
  for (int i = 1; i < 56; i++) {
    float r = sqrt(float(i) / 56.0) * 26.0, t = a + float(i) * 2.39996;
    vec4 q = textureLod(uTex, vUv + vec2(cos(t), sin(t)) * r / uRes, 0.0);
    float k = coc(q.a); if (q.a > c.a + 0.5) k = min(k, me * 1.6);
    float m = smoothstep(r - 1.5, r + 1.0, k); s += q.rgb * m; w += m;
  }
  o = vec4(s / w, c.a);
}`.replace('float coc', 'float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }\nfloat coc');
const FINAL_FS = `${HEAD}
in vec2 vUv; out vec4 o; uniform sampler2D uTex, uBloom; uniform float uExp, uGrain, uSeed, uVig, uStock; uniform vec2 uRes;
vec3 agx(vec3 v) {
  v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
  v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = v * v, b = a * a;
  return 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
}
vec3 out_(vec3 v) { return mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v; }
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 q = vUv - 0.5;
  vec3 c = textureLod(uTex, vUv, 0.0).rgb, b = texture(uBloom, vUv).rgb / 4.15; // the chain is a sum of six levels
  c = mix(c, b, 0.075);
  c += b * vec3(0.05, 0.012, 0.004); // halation: light bouncing back through the red layer
  c *= uExp * (1.0 - uVig * smoothstep(0.1, 0.95, dot(q, q) * 1.9));
  float L = dot(c, vec3(0.3, 0.52, 0.18));
  if (uStock > 1.5) c = vec3(L);
  c = agx(c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (uStock < 0.5) { // colour negative: warm highlights, open shadows
    c = pow(max(c, 0.0), vec3(1.45)) * vec3(1.05, 1.01, 0.97) * 1.1; l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + (c - l) * 1.34;
  } else if (uStock < 1.5) { // slide: hard and saturated
    c = pow(max(c, 0.0), vec3(1.42)); l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + (c - l) * 1.72;
  } else if (uStock < 2.5) { c = pow(max(c, 0.0), vec3(1.4)) * vec3(1.0, 0.985, 0.95) * 1.06;
  } else { l = pow(max(l, 0.0), 1.25); c = mix(vec3(0.035, 0.115, 0.23), vec3(0.93, 0.95, 0.94), smoothstep(0.02, 0.95, l)); c.r = mix(c.r, c.r * c.r, 0.35); }
  c = out_(max(c, 0.0));
  vec2 g = floor(gl_FragCoord.xy / 1.5);
  float n = h(g) + h(g + 17.0) - 1.0 + (h(gl_FragCoord.xy + 5.0) - 0.5) * 0.7;
  l = clamp(dot(c, vec3(0.33)), 0.0, 1.0);
  c += n * uGrain * (0.35 + 1.3 * l * (1.0 - l) * 2.0);
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const NOFRAG = `${HEAD} void main() {}`;

export const SHADERS: Record<string, [string, string]> = {
  skylut: [FULL, SKYLUT_FS],
  far: [FULL, FAR_FS],
  sky: [SKY_VS, SKY_FS],
  star: [STAR_VS, STAR_FS],
  terrain: [TERRAIN_VS, TERRAIN_FS],
  water: [WATER_VS, WATER_FS],
  tree: [TREE_VS, TREE_FS],
  treeShadow: [TREE_VS, TREE_SHADOW_FS],
  grass: [GRASS_VS, GRASS_FS],
  mesh: [MESH_VS, MESH_FS],
  meshShadow: [MESH_VS, NOFRAG],
  tex: [TEX_VS, TEX_FS],
  beam: [BEAM_VS, BEAM_FS],
  glow: [GLOW_VS, GLOW_FS],
  copy: [FULL, COPY_FS],
  down: [FULL, DOWN_FS],
  up: [FULL, UP_FS],
  meter: [FULL, METER_FS],
  dof: [FULL, DOF_FS],
  final: [FULL, FINAL_FS],
};
