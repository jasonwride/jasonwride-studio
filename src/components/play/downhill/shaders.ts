export const SCENE_V = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 ink; layout(location=3) in float mat;
layout(location=4) in mat4 M; layout(location=8) in vec2 misc; // id, unused
uniform mat4 VP; uniform vec3 eye;
out vec3 vN; out vec3 vW; out vec3 vInk; flat out float vMat; flat out float vId; out float vD;
void main(){
  vec4 w = M*vec4(p,1.);
  // inverse-transpose is overkill here: divide out per-axis scale
  mat3 R = mat3(M); vec3 s = vec3(dot(R[0],R[0]),dot(R[1],R[1]),dot(R[2],R[2]));
  vN = R*(n/max(s,1e-6)); vW = w.xyz; vInk = ink; vMat = mat; vId = misc.x; vD = distance(w.xyz,eye);
  gl_Position = VP*w;
  if (misc.y > .5) gl_Position.z -= .0011*gl_Position.w; // decals sit on the snow
}`;

export const SCENE_F = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vW; in vec3 vInk; flat in float vMat; flat in float vId; in float vD;
uniform vec3 L; uniform float cut;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
float h2(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
void main(){
  if (vD < cut) discard;
  vec3 n = normalize(vN);
  float d = dot(n,L);
  vec3 k = vInk;
  if (vMat < .5) {
    float s = 1.-smoothstep(-.35,.55,d);
    k.g += s*.5*(1.-k.g*.4);
    k.b += s*.12*step(.5,k.r+k.g);
  } else if (vMat < 1.5) { // snow
    float lane = vInk.x;                    // 0 mid-run, 1 at its edge
    float sh = clamp((.70-d)*1.25,0.,.8);
    k = vec3(0.,sh,0.);
    float near = 1.-smoothstep(25.,75.,vD);
    float cord = smoothstep(.62,.8,abs(fract(vInk.y*.9)-.5)*2.);
    k.g += cord*.16*near*(1.-smoothstep(.75,.98,lane));
    vec2 c = floor(vW.xz*vec2(1.6,.55)); float r = h2(c);
    vec2 f = fract(vW.xz*vec2(1.6,.55))-.5;
    k.g += step(.955,r)*step(abs(f.x),.09)*step(abs(f.y),.36)*.6*(1.-smoothstep(40.,95.,vD));
  } else if (vMat > 2.5) {                  // blown snow
    float s = 1.-smoothstep(-.5,.45,d);
    k = vec3(vInk.r, s*.42, 0.);
  }
  float fog = 1.-exp(-pow(vD/235.,2.2));
  k = mix(k, vec3(.10,.16,0.), fog);
  o0 = vec4(clamp(k,0.,1.),1.);
  o1 = vec4(n*.5+.5, vId/255.);
}`;

export const POST_V = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0.,1.); }`;

// The press: three plates, two of them halftoned, none of them quite lined up.
export const POST_F = `#version 300 es
precision highp float;
uniform sampler2D tInk, tNor, tDep;
uniform vec2 res; uniform float px; uniform float boil; uniform float near, far;
uniform vec2 offA, offB; uniform vec3 paper, cA, cB, cK; uniform float dark;
uniform vec3 fw, rt, up; uniform vec2 tanf; uniform vec3 sunDir; uniform float whoosh;
out vec4 o;
float h1(float p){ return fract(sin(p*127.1)*43758.5453); }
float h2(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
float n1(float x){ float i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(h1(i),h1(i+1.),f); }
float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float ridge(float a){ return n1(a*3.)*.5+n1(a*7.+4.)*.27+n1(a*17.+9.)*.12+n1(a*41.)*.05; }
vec3 sky(vec2 uv){
  vec3 d = normalize(fw + rt*uv.x*tanf.x + up*uv.y*tanf.y);
  float az = atan(d.x,-d.z), el = asin(d.y);
  float r = distance(d,sunDir);
  vec3 k = vec3(.10,.05,0.);
  k.r += .34*exp(-max(el+.05,0.)*4.5);
  k.g += smoothstep(.1,.75,el)*.45;
  if (r < .185) k = vec3(1.,0.,0.);
  float a = -.02+.15*ridge(az+7.);
  if (el < a) { float t=(a-el); k = vec3(.12, .26+.2*step(.5,n1(az*60.+el*70.))*smoothstep(.05,.0,t), 0.); }
  float b = -.13+.17*ridge(az*1.3+2.);
  if (el < b) { float t=b-el; float c=step(.035+.03*n1(az*90.),t); k = vec3(0.,mix(.10,.58,c),0.); }
  k = mix(k, vec3(.10,.16,0.), smoothstep(-.12,-.26,el));
  return k;
}
vec3 inkAt(vec2 q){
  ivec2 i = ivec2(clamp(q,vec2(0.),res-1.));
  if (texelFetch(tDep,i,0).r >= 1.) return sky(q/res*2.-1.);
  return texelFetch(tInk,i,0).rgb;
}
float dot_(vec2 q, float c, float a, float cell){
  mat2 m = mat2(cos(a),-sin(a),sin(a),cos(a));
  vec2 g = m*q/cell*6.28318;
  float s = .5+.25*(cos(g.x)+cos(g.y));
  float w = 1.5/cell;
  return smoothstep(s-w,s+w,c*(1.+2.*w)-w);
}
float dep(vec2 q){ return texelFetch(tDep,ivec2(clamp(q,vec2(0.),res-1.)),0).r; }
vec4 nor(vec2 q){ return texelFetch(tNor,ivec2(clamp(q,vec2(0.),res-1.)),0); }
void main(){
  vec2 q = gl_FragCoord.xy;
  // hand-inked lines: redrawn a few times a second
  vec2 wob = (vec2(n2(q/(26.*px)+boil),n2(q/(26.*px)+boil+40.))-.5)*2.2*px;
  vec2 e = q+wob; float w = max(1.,.95*px);
  float c = dep(e);
  float x0=dep(e-vec2(w,0)),x1=dep(e+vec2(w,0)),y0=dep(e-vec2(0,w)),y1=dep(e+vec2(0,w));
  float lin = near*far/(far-min(c,min(min(x0,x1),min(y0,y1)))*(far-near));
  float lap = (abs(x0+x1-2.*c)+abs(y0+y1-2.*c))/max(1.-c,2e-5);
  vec4 nc=nor(e), a0=nor(e-vec2(w,0)),a1=nor(e+vec2(w,0)),b0=nor(e-vec2(0,w)),b1=nor(e+vec2(0,w));
  float idd = max(max(abs(a0.a-nc.a),abs(a1.a-nc.a)),max(abs(b0.a-nc.a),abs(b1.a-nc.a)));
  float nd = 0.;
  if (nc.a>.001) nd = max(distance(a0.xyz,a1.xyz),distance(b0.xyz,b1.xyz));
  float line = max(step(.002,idd), max(smoothstep(.1,.3,lap), smoothstep(.55,.75,nd)));
  line *= 1.-smoothstep(70.,210.,lin)*.85;

  float cell = 4.6*px;
  float A = inkAt(q+offA*px).r, B = inkAt(q+offB*px).g, K = inkAt(q).b;
  vec2 g = q/px;
  float grain = n2(g*.9)*.6+n2(g*.33)*.4;
  float da = dot_(q,A,1.309,cell)*(.86+.2*grain);
  float db = dot_(q,B,.262,cell)*(.84+.22*grain);
  float dk = max(dot_(q,K,.785,cell*.8), line)*(.93+.08*grain);
  // flecks where the ink didn't take
  float fleck = step(.986,h2(floor(g*.8)))*step(.5,n2(g*.05));
  da *= 1.-fleck*.7; db *= 1.-fleck*.7;
  // rushed: streaks at the edges of the sheet
  vec2 u = q/res*2.-1.; float ang = atan(u.y,u.x)*46.;
  float st = step(.87,h1(floor(ang)+floor(boil*7.)))*smoothstep(1.05-.35*whoosh,1.5,length(u)+.25*h1(floor(ang)+3.));
  dk = max(dk, st*step(.05,whoosh)*step(abs(fract(ang)-.5),.22));
  da=clamp(da,0.,1.); db=clamp(db,0.,1.); dk=clamp(dk,0.,1.);
  vec3 col = paper*(1.-.035*(grain-.5)*2.);
  vec3 lightA = mix(vec3(1.),cA,da), lightB = mix(vec3(1.),cB,db);
  vec3 onLight = col*lightA*lightB;
  vec3 onDark = mix(mix(col,cB,db),cA,da);
  col = mix(onLight,onDark,dark);
  col = mix(col,cK,dk);
  o = vec4(col,1.);
}`;
