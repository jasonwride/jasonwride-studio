const HEAD = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
`;
const LIGHTING = `
uniform vec3 uSun, uSunC, uSky, uGround;
uniform sampler2DShadow uShade;
uniform sampler2D uGrain;
uniform float uSoft;
float shade(vec4 s, float nl) {
  vec3 q = s.xyz / s.w * .5 + .5;
  vec2 e = abs(q.xy - .5);
  float inside = 1. - smoothstep(.44, .5, max(e.x, e.y));
  if (inside <= 0. || q.z > 1.) return 1.;
  float a = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
  mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
  float t = 0.;
  for (int i = 0; i < 10; i++) {
    float k = float(i) * 2.39996;
    vec2 o = r * vec2(cos(k), sin(k)) * sqrt((float(i) + .5) / 10.) * uSoft;
    t += texture(uShade, vec3(q.xy + o, q.z - .0009 - .002 * (1. - nl)));
  }
  return mix(1., t / 10., inside);
}`;

export const SCENE_V = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in float aF;
layout(location=2) in vec3 aCol;
layout(location=3) in float aMat;
uniform mat4 uVP, uLight;
out vec3 vP; out float vF; out vec3 vC; flat out int vM; out vec4 vS;
void main() {
  vP = aPos; vF = aF; vC = aCol; vM = int(aMat + .5);
  vS = uLight * vec4(aPos, 1.);
  gl_Position = uVP * vec4(aPos, 1.);
}`;

export const SCENE_F = `${HEAD}
in vec3 vP; in float vF; in vec3 vC; flat in int vM; in vec4 vS;
uniform vec3 uEye, uHaze, uGlow, uFar;
uniform float uTime;
${LIGHTING}
out vec4 o;
void main() {
  vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
  vec3 to = uEye - vP;
  float dist = length(to);
  if (dot(n, to) < 0.) n = -n;
  vec3 c = vC * vC;
  vec2 gu = abs(n.y) > .7 ? vP.xz : vec2(vP.x + vP.z, vP.y);
  float near = exp(-dist * .012);
  vec4 g = texture(uGrain, gu * .09), g2 = texture(uGrain, gu * .021 + .4);
  c *= 1. + (g.r - .5) * .34 * near + (g2.g - .5) * .16;
  float nl = dot(n, uSun);
  float px = max(fwidth(vF), 1e-5);
  float ao = 1.;
  if (vM == 0) {
    // the cut edge catches the light, and the next sheet up leaves a soft dark line at its foot
    float e = 1. - smoothstep(.6, 1.9, vF / px);
    c = mix(c, c * 1.25 + .14, e * smoothstep(420., 60., dist) * .85);
    ao = 1. - .38 * smoothstep(.62, 1., vF) * smoothstep(1., .2, px);
  } else if (vM == 1) {
    float l = fract(vF * 5.);
    float lp = px * 5.;
    c *= 1. - .3 * smoothstep(lp * 1.6, 0., min(l, 1. - l)) * smoothstep(.7, .2, lp);
    c *= .9 + .1 * step(.5, fract(vF * 2.5));
    ao = .74 + .26 * vF;
  } else if (vM == 2) {
    // strips of blue paper, sliding
    float w = vP.z * .55 + sin(vP.x * .9 + vP.z * .13) * .7 - uTime * 1.3;
    float k = floor(w), f = fract(w);
    c = mix(c, vec3(.045, .2, .3), .35 * fract(sin(k * 91.7) * 437.5));
    c += .13 * smoothstep(.14, .0, f) * smoothstep(300., 40., dist);
    c = mix(c + .2, c, smoothstep(.04, .12, vF));
  } else if (vM == 4) {
    // strata, drawn on
    float y = vP.y * .34 + (texture(uGrain, vec2(vP.x * .006, vP.z)).b - .5) * 3.;
    float k = floor(y), f = fract(y), w = fwidth(y);
    c *= .86 + .3 * fract(sin(k * 53.7) * 917.3);
    c *= 1. - .3 * smoothstep(w * 1.5, 0., min(f, 1. - f)) * near;
  }
  float s = shade(vS, max(nl, 0.));
  // thin card lets a little light through from behind
  float lit = vM == 4 ? .3 + .6 * abs(nl) : vM == 3 || vM == 5 ? .35 + .65 * abs(nl) : max(nl, 0.);
  vec3 L = uSunC * lit * mix(s, 1., vM == 5 ? .7 : vM == 4 ? .75 : 0.) + mix(uGround, uSky, n.y * .5 + .5) * ao;
  c *= L;
  vec3 v = -to / dist;
  float fog = smoothstep(90., 540., dist);
  fog = fog * (.35 + .65 * fog);
  vec3 hz = uHaze + uGlow * pow(max(dot(v, uFar), 0.), 6.);
  c = mix(c, hz, vM == 5 ? fog * .7 : fog);
  o = vec4(sqrt(max(c, 0.)), 1.);
}`;

export const SHEET_V = `${HEAD}
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aUv;
uniform mat4 uModel, uVP, uLight;
out vec3 vP; out vec2 vUv; out vec4 vS;
void main() {
  vec4 p = uModel * vec4(aPos, 1.);
  vP = p.xyz; vUv = aUv; vS = uLight * p;
  gl_Position = uVP * p;
}`;
export const SHEET_F = `${HEAD}
in vec3 vP; in vec2 vUv; in vec4 vS;
uniform sampler2D uPhoto;
uniform vec3 uEye;
uniform int uMode; // 0 paper, 1 desk, 2 line
uniform vec4 uCrease[12];
uniform int uCreases;
uniform float uWorn, uGuide;
${LIGHTING}
out vec4 o;
vec2 cell(vec2 i) { return fract(sin(vec2(dot(i, vec2(127.1, 311.7)), dot(i, vec2(269.5, 183.3)))) * 43758.5453); }
float seg(vec2 p, vec4 s) {
  vec2 a = s.xy * vec2(1.414, 1.), b = s.zw * vec2(1.414, 1.);
  vec2 d = b - a; float t = clamp(dot(p - a, d) / dot(d, d), 0., 1.);
  vec2 q = p - a - d * t;
  return length(q) * sign(d.x * q.y - d.y * q.x);
}
void main() {
  if (uMode == 2) { o = vec4(.16, .12, .1, .3); return; }
  vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
  if (dot(n, uEye - vP) < 0.) n = -n;
  vec3 c;
  if (uMode == 1) {
    // a cutting mat
    vec2 u = vP.xy * 4.;
    vec2 w = fwidth(u) * .7;
    vec2 a = abs(fract(u - .5) - .5), b = abs(fract(u / 4. - .5) - .5);
    float thin = max(smoothstep(w.x, 0., a.x), smoothstep(w.y, 0., a.y));
    float bold = max(smoothstep(w.x * .5, 0., b.x), smoothstep(w.y * .5, 0., b.y));
    float diag = smoothstep(fwidth(u.x) * 1.2, 0., abs(u.x - u.y) * .7);
    c = vec3(.028, .15, .135) * (1. + (texture(uGrain, vP.xy * .9).r - .5) * .3);
    c += vec3(.1, .2, .15) * (thin * .28 + bold * .6 + diag * .4);
  } else {
    vec2 p = vUv * vec2(1.414, 1.);
    vec4 g = texture(uGrain, p * 2.1);
    if (gl_FrontFacing) {
      c = vec3(.9, .86, .77) * (.95 + g.r * .1);
      // a hint of the picture through the back
      c *= mix(vec3(1.), pow(texture(uPhoto, vUv).rgb, vec3(.5)), .1);
    } else {
      vec3 ph = texture(uPhoto, vUv).rgb;
      c = ph * ph * (.97 + g.r * .06);
      vec2 e = min(vUv, 1. - vUv) * vec2(1.414, 1.);
      c = mix(vec3(.9, .87, .8), c, smoothstep(.028, .031, min(e.x, e.y)));
    }
    float dark = 0., light = 0.;
    for (int i = 0; i < uCreases; i++) {
      float d = seg(p, uCrease[i]);
      float w = .0035 + .002 * texture(uGrain, p * .7).g;
      light += smoothstep(w, 0., abs(d - w * .5));
      dark += smoothstep(w * 3.5, 0., abs(d + w * 1.6));
    }
    c = mix(c, vec3(.93, .9, .84), min(light, 1.) * .5 * uGuide);
    c *= 1. - min(dark, 1.) * .22 * uGuide;
    // crumpled: facets with sharp edges, more of them the harder it hit
    if (uWorn > .01) for (float k = 0.; k < 2.; k++) {
      vec2 q = p * (3.2 + k * 3.7) + k * 5.3, id = floor(q), f = q - id;
      vec2 b1 = vec2(9.), i1 = vec2(0.), i2 = vec2(0.); float d1 = 9., e = 9.;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(x, y), r = g + cell(id + g) - f; float d = dot(r, r);
        if (d < d1) { d1 = d; b1 = r; i1 = id + g; }
      }
      for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        vec2 g = vec2(x, y), r = g + cell(id + g) - f;
        if (dot(r - b1, r - b1) > 1e-5) { float d = dot(.5 * (b1 + r), normalize(r - b1)); if (d < e) { e = d; i2 = id + g; } }
      }
      // each edge breaks at its own point
      float on = step(1. - uWorn * .75, fract(dot(cell(i1) + cell(i2), vec2(7.13, 3.77))));
      float w = .012 + .008 * k;
      c = mix(c, vec3(.92, .89, .82), on * smoothstep(w * 1.6, w * .3, e) * .6);
      c *= 1. - on * .16 * smoothstep(w * 7., 0., e);
      c *= 1. + (cell(i1 + 9.).x - .5) * .16 * uWorn;
    }
  }
  float nl = max(dot(n, uSun), 0.);
  float back = max(-dot(n, uSun), 0.);
  c *= uSunC * (nl * shade(vS, nl) + back * .3) + mix(uGround, uSky, n.y * .5 + .5);
  o = vec4(sqrt(max(c, 0.)), 1.);
}`;

export const SHADE_V = `${HEAD}
layout(location=0) in vec3 aPos;
uniform mat4 uModel, uLight;
void main() { gl_Position = uLight * uModel * vec4(aPos, 1.); }`;
export const SHADE_F = `${HEAD}
void main() {}`;

export const SKY_V = `${HEAD}
out vec2 vQ;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vQ = p * 2. - 1.; gl_Position = vec4(vQ, .99999, 1.); }`;
export const SKY_F = `${HEAD}
in vec2 vQ;
uniform vec3 uR, uU, uF, uTop, uLow, uHaze, uDisc, uGlow, uFar;
uniform float uNight;
uniform sampler2D uGrain;
out vec4 o;
float wob(float a, float k) { return texture(uGrain, vec2(a * .11 + k * .37, k * .173)).b - .5; }
void main() {
  vec3 d = normalize(uF + uR * vQ.x + uU * vQ.y);
  float az = atan(d.x, d.z), el = asin(d.y);
  vec4 g = texture(uGrain, vec2(az, el) * 2.3);
  // the sky is torn strips, each a little lower and paler than the last
  vec3 c = uTop;
  float N = 7.;
  for (float i = 1.; i <= 7.; i++) {
    float h = .78 - i * .105 + wob(az * 1.3, i) * .11;
    float t = i / N;
    vec3 s = mix(uTop, uLow, t);
    c *= 1. - .16 * smoothstep(.035, 0., el - h) * step(h, el);
    float e = smoothstep(.0012, -.0012, el - h);
    c = mix(c, s, e);
    c += e * smoothstep(-.007, 0., el - h) * .09;
    if (i == 5.) {
      // the sun goes in between two strips
      float a = acos(clamp(dot(d, uFar), -1., 1.));
      float w = fwidth(a);
      c *= 1. - .2 * smoothstep(.16, .115, a) * smoothstep(-.05, .02, el);
      c = mix(c, uDisc, smoothstep(w, -w, a - .115));
      c = mix(c, uDisc * 1.12 + .03, smoothstep(w, -w, a - .088));
    }
    if (uNight > 0. && i < 5.) {
      // stars are pinholes with a lamp behind
      vec2 q = vec2(az, el) * 15. + i * 7.3;
      vec2 id = floor(q), f = fract(q) - .5;
      vec2 j = vec2(fract(sin(dot(id, vec2(41.3, 17.7))) * 4375.5), fract(sin(dot(id, vec2(7.1, 91.9))) * 1937.3));
      float r = length(f - (j - .5) * .7);
      c = mix(c, vec3(1., .93, .7), uNight * step(.62, j.x) * smoothstep(.055 + .04 * j.y, .02, r) * step(h, el + .2));
    }
  }
  // cut-out mesas along the horizon
  for (float i = 0.; i < 3.; i++) {
    float x = az * (3.2 + i * 1.7) + i * 11.;
    float cell = floor(x), f = fract(x);
    float a = fract(sin(cell * 71.3 + i) * 913.7), b = fract(sin((cell + 1.) * 71.3 + i) * 913.7);
    float flat_ = mix(a, b, smoothstep(.42, .58, f));
    float h = .1 - i * .042 + flat_ * (.1 - i * .02) + wob(az * 5., i + 9.) * .012;
    vec3 s = mix(mix(uTop, uHaze, .45), uHaze, i * .38 + .12);
    c *= 1. - .2 * smoothstep(.02, 0., el - h) * step(h, el);
    c = mix(c, s, smoothstep(.001, -.001, el - h));
  }
  c = mix(c, uHaze, smoothstep(.02, -.03, el));
  c += uGlow * pow(max(dot(d, uFar), 0.), 6.) * .6;
  c *= .97 + g.r * .06;
  o = vec4(sqrt(max(c, 0.)), 1.);
}`;
