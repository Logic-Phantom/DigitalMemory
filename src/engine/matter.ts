// 전시실의 재질. 참나무 마루, 대리석, 회벽, 캔버스 천의 결을 그래픽 장치에서 한 번 계산해 둔다. 외부 이미지는 쓰지 않는다.
import * as THREE from 'three';

/** 이어 붙여도 표가 나지 않는 잡음. rep 는 한 장에 들어가는 칸 수 */
const NOISE = `
float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p, vec2 rep) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  vec2 a = mod(i, rep), b = mod(i + 1., rep);
  return mix(mix(h1(a), h1(vec2(b.x, a.y)), f.x), mix(h1(vec2(a.x, b.y)), h1(b), f.x), f.y);
}
float fbm(vec2 p, vec2 rep, int n) {
  float s = 0., k = .5;
  for (int i = 0; i < n; i++) { s += k * vn(p, rep); p = p * 2. + 0.; rep *= 2.; k *= .5; }
  return s;
}`;

export interface Matter {
  oak: THREE.Texture;
  stone: THREE.Texture;
  plaster: THREE.Texture;
  weave: THREE.Texture;
  dispose(): void;
}

/** 참나무 널. 가로 0.8m, 세로 3.2m */
const OAK = `
vec3 oak(vec2 uv) {
  float warp = fbm(uv * vec2(3., 5.), vec2(3., 5.), 4);
  // 나이테: 널을 비스듬히 켠 자리에서 길게 늘어진 산 모양이 된다
  float x = uv.x * 13. + warp * 1.05 + .16 * fbm(uv * vec2(7., 11.), vec2(7., 11.), 3);
  float ring = fract(x + .0);
  ring = smoothstep(0., .72, ring) * (1. - smoothstep(.86, 1., ring));
  float fine = fract(x * 5. + .8 * vn(uv * vec2(30., 24.), vec2(30., 24.)));
  fine = smoothstep(0., .8, fine) * (1. - smoothstep(.9, 1., fine));
  float fiber = fbm(uv * vec2(260., 9.), vec2(260., 9.), 3);
  float pore = smoothstep(.72, .9, vn(uv * vec2(420., 60.), vec2(420., 60.))) * (.25 + .75 * ring);
  float fleck = smoothstep(.83, .96, vn(uv * vec2(70., 34.) + 9., vec2(70., 34.)));
  float tone = .5 + .5 * (fbm(uv * vec2(4., 3.) + 3., vec2(4., 3.), 3) - .45);
  vec3 c = mix(vec3(.49, .345, .21), vec3(.60, .445, .29), tone);
  c *= 1. - .085 * ring - .05 * fine;
  c *= .91 + .18 * fiber;
  c *= 1. - .2 * pore;
  return c + vec3(.035, .03, .02) * fleck;
}`;
/** 어두운 바탕에 밝은 결이 흐르는 대리석. 새어 나온 빛과 비친 모습이 잘 보인다. 2.4m 사방 */
const STONE = `
// 한 방향으로 흐르며 끊겼다 이어지는 결. dir 는 정수라야 이음매가 없다
float vein(vec2 uv, vec2 dir, float k, float w) {
  float bend = fbm(uv * k, vec2(k), 6) - .47, hide = fbm(uv * (k + 2.) + 5., vec2(k + 2.), 3);
  float v = abs(fract(dot(uv, dir) + bend * .85) - .5) * 2.;
  float thick = w * (.35 + 1.3 * fbm(uv * (k + 6.) + 2., vec2(k + 6.), 2));
  return pow(smoothstep(thick, 0., v), 1.5) * smoothstep(.40, .60, hide);
}
vec3 stone(vec2 uv) {
  float cloud = fbm(uv * 4., vec2(4.), 6);
  float speck = fbm(uv * 160., vec2(160.), 3);
  vec3 c = mix(vec3(.105, .099, .094), vec3(.19, .18, .17), smoothstep(.3, .7, cloud));
  c = mix(c, vec3(.26, .21, .165), .5 * vein(uv + .37, vec2(3., 1.), 5., .07));
  c = mix(c, vec3(.50, .485, .46), .6 * vein(uv, vec2(2., 1.), 3., .055));
  c = mix(c, vec3(.42, .41, .39), .55 * vein(uv + .61, vec2(1., -2.), 4., .035));
  return c * (.95 + .1 * speck);
}`;
/** 롤러로 칠한 회벽. 위에서 비춘 빛을 받은 요철의 밝기만 담는다. 0.8m 사방 */
const PLASTER = `
float bump(vec2 uv) {
  return .62 * fbm(uv * 90., vec2(90.), 3) + .3 * fbm(uv * 28., vec2(28.), 3) + 1.4 * fbm(uv * 5., vec2(5.), 3);
}`;

export function makeMatter(renderer: THREE.WebGLRenderer): Matter {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  const all: THREE.WebGLRenderTarget[] = [];
  const draw = (w: number, h: number, head: string, body: string) => {
    const t = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8 });
    const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `precision highp float; varying vec2 vUv; ${NOISE} ${head} void main() { vec2 uv = vUv; ${body} }` });
    quad.material = m;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(t);
    renderer.render(quad, cam);
    renderer.setRenderTarget(before);
    m.dispose();
    all.push(t);
    return t.texture;
  };
  const out = {
    oak: draw(1024, 2048, OAK, 'gl_FragColor = vec4(oak(uv), 1.);'),
    stone: draw(1024, 1024, STONE, 'gl_FragColor = vec4(stone(uv), 1.);'),
    plaster: draw(512, 512, PLASTER, 'float e = 1. / 512.; float a = bump(uv), b = bump(uv + vec2(0., e)), c = bump(uv + vec2(e, 0.)); gl_FragColor = vec4(vec3(clamp(.5 + (a - b) * 3.4 + (a - c) * 1.2, 0., 1.)), 1.);'),
    weave: draw(256, 256, '', 'vec2 g = uv * 16.; vec2 f = abs(fract(g) - .5) * 2.; float o = mod(floor(g.x) + floor(g.y), 2.); float t = mix(1. - f.x * f.x * .8, 1. - f.y * f.y * .8, o); gl_FragColor = vec4(vec3(.5 + .5 * t * (.86 + .28 * h1(floor(g)))), 1.);'),
  };
  quad.geometry.dispose();
  return { ...out, dispose: () => all.forEach((t) => t.dispose()) };
}

// ---------- 구운 빛을 입은 면 ----------
/** 구운 빛(lm)을 받는 벽과 천장. at 은 면 위의 자리(m) */
export const wallMaterial = (light: THREE.Texture, m: Matter, tone: THREE.ColorRepresentation, rough = 1) =>
  new THREE.ShaderMaterial({
    uniforms: { lm: { value: light }, plaster: { value: m.plaster }, tone: { value: new THREE.Color(tone) }, rough: { value: rough }, leakOn: { value: 0 }, ...LEAK_UNIFORMS() },
    vertexShader: 'attribute vec2 at; varying vec2 vUv, vAt; varying vec3 vP, vN; void main() { vUv = uv; vAt = at; vP = (modelMatrix * vec4(position, 1.)).xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform sampler2D lm, plaster; uniform vec3 tone; uniform float rough, leakOn; varying vec2 vUv, vAt; varying vec3 vP, vN; ${LEAK}
      void main() {
        vec3 e = texture2D(lm, vUv).rgb;
        if (leakOn > .5) e += leak(vP, vN);
        float b = texture2D(plaster, vAt / .8).r - .5;
        gl_FragColor = vec4(tone * e * (1. + b * .17 * rough), 1.);
      }`,
  });

/** 열리는 문틈으로 새어 나온 빛. 문 앞 방에서만 쓴다. 문 저편의 밝은 방을 여러 점으로 나눠, 문짝에 가리지 않은 점의 빛만 더한다 */
export const LEAK_UNIFORMS = () => ({ hinge: { value: new THREE.Vector4(0, 0, 0.95, 2.72) }, swing: { value: new THREE.Vector2() }, beam: { value: new THREE.Color(0, 0, 0) } });
const LEAK = `
uniform vec4 hinge; uniform vec2 swing; uniform vec3 beam;
bool cut(vec2 a, vec2 b, vec2 c, vec2 d) {
  vec2 r = b - a, s = d - c, q = c - a;
  float k = r.x * s.y - r.y * s.x;
  float t = (q.x * s.y - q.y * s.x) / k, u = (q.x * r.y - q.y * r.x) / k;
  return t > 0. && t < 1. && u > 0. && u < 1.;
}
vec3 leak(vec3 p, vec3 n) {
  if (beam.r <= 0. || p.z < hinge.y + .02) return vec3(0.);
  float s = 0.;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec2 l0 = vec2(hinge.x - hinge.z, hinge.y), r0 = vec2(hinge.x + hinge.z, hinge.y);
  vec2 l1 = l0 + hinge.z * vec2(cos(swing.x), -sin(swing.x)), r1 = r0 + hinge.z * vec2(-cos(swing.y), -sin(swing.y));
  for (int i = 0; i < 20; i++) {
    float f = (float(i) + j) / 20.;
    vec3 q = vec3(hinge.x + (f - .5) * 1.7, .8 + 3.2 * fract(f * 7. + .3), hinge.y - 3.6);
    vec3 d = q - p;
    float t = (hinge.y - p.z) / d.z;
    vec3 c = p + d * t;
    if (abs(c.x - hinge.x) > hinge.z || c.y > hinge.w) continue;
    if (cut(p.xz, q.xz, l0, l1) || cut(p.xz, q.xz, r0, r1)) continue;
    float r2 = dot(d, d);
    s += max(0., dot(n, d)) * abs(d.z) / (r2 * r2);
  }
  // 닫힌 문 아래의 가는 틈
  float under = n.y > .5 && abs(p.x - hinge.x) < hinge.z ? .055 * exp(-max(0., p.z - hinge.y - .17) * 8.) : 0.;
  // 어둠에 익은 눈에는 새어 나온 빛이 실제보다 밝게 느껴진다
  return beam * (s * 11. + under);
}`;

/** 윤이 나는 바닥. mirror 는 바닥에 비친 방(거꾸로 그린 것), 먼 것일수록 흐리게 비친다 */
export const floorMaterial = (light: THREE.Texture, m: Matter, kind: 'oak' | 'stone') =>
  new THREE.ShaderMaterial({
    defines: kind === 'oak' ? { OAK: 1 } : {},
    uniforms: {
      lm: { value: light }, skin: { value: kind === 'oak' ? m.oak : m.stone }, mirror: { value: null }, deep: { value: null }, screen: { value: new THREE.Vector2(1, 1) }, clip: { value: new THREE.Vector2(0.05, 80) }, mirrorOn: { value: 0 }, leakOn: { value: 0 }, ...LEAK_UNIFORMS(),
    },
    vertexShader: 'attribute vec2 at; varying vec2 vUv, vAt; varying vec3 vP; varying float vZ; void main() { vUv = uv; vAt = at; vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; vec4 v = viewMatrix * w; vZ = -v.z; gl_Position = projectionMatrix * v; }',
    fragmentShader: `uniform sampler2D lm, skin, mirror, deep; uniform vec2 screen, clip; uniform float mirrorOn, leakOn; varying vec2 vUv, vAt; varying vec3 vP; varying float vZ; ${LEAK}
      float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main() {
        vec3 c; vec2 tilt; float gloss; float seam;
        #ifdef OAK
          // 폭 19cm, 길이가 다른 널을 어긋나게 깐다. 널마다 다른 자리의 나뭇결을 쓴다
          float wide = .19, row = floor(vAt.x / wide), at = vAt.x - row * wide;
          float len = 1.9 + .9 * h(vec2(row, 3.)), y = vAt.y + 40. + h(vec2(row, 7.)) * len;
          float col = floor(y / len), along = y - col * len;
          vec2 id = vec2(row, col);
          float a = h(id + 1.7), b = h(id + 9.1), d = h(id + 23.);
          vec2 uv = vec2(at / .8 * (a > .5 ? 1. : -1.) + a * 7.3, vAt.y / 3.2 * (d > .5 ? 1. : -1.) + b * 5.1);
          c = texture2D(skin, uv).rgb;
          c *= mix(vec3(.84, .82, .79), vec3(1.07, 1.065, 1.05), b);
          vec2 e = vec2(min(at, wide - at), min(along, len - along));
          vec2 fw = max(vec2(fwidth(vAt.x), fwidth(vAt.y)), .0004);
          seam = max(1. - smoothstep(.0009, .0009 + fw.x * 1.2 + .0008, e.x), .8 * (1. - smoothstep(.0008, .0008 + fw.y * 1.2 + .0008, e.y))) * clamp(.004 / max(fw.x, .002), .3, 1.);
          c *= 1. - .62 * seam;
          tilt = (vec2(a, d) - .5) * .012 + (vec2(at / wide) - .5) * .006;
          gloss = .85 * (1. - .7 * seam) * (.86 + .28 * dot(c, vec3(.5)));
        #else
          float big = 1.2; vec2 g = vAt / big, id = floor(g), f = (g - id) * big;
          float a = h(id + 4.), b = h(id + 11.);
          vec2 uv = (a > .5 ? f : big - f) / 2.4 + vec2(a, b) * 3.;
          c = texture2D(skin, uv).rgb * (.94 + .12 * b);
          vec2 e = min(f, big - f); vec2 fw = max(vec2(fwidth(vAt.x), fwidth(vAt.y)), .0004);
          vec2 s2 = 1. - smoothstep(vec2(.0012), vec2(.002) + fw, e);
          seam = max(s2.x, s2.y) * clamp(.004 / max(max(fw.x, fw.y), .002), .3, 1.);
          c *= 1. - .5 * seam;
          tilt = (vec2(a, b) - .5) * .004;
          gloss = .95 * (1. - .8 * seam);
        #endif
        vec3 e0 = texture2D(lm, vUv).rgb;
        if (leakOn > .5) e0 += leak(vP, vec3(0., 1., 0.));
        vec3 col0 = c * e0;
        if (mirrorOn > .5) {
          vec3 v = normalize(cameraPosition - vP);
          float f0 = .042 + .958 * pow(1. - clamp(v.y, 0., 1.), 5.);
          vec2 s = gl_FragCoord.xy / screen + tilt;
          float zb = texture2D(deep, s).r * 2. - 1.;
          float z = 2. * clip.x * clip.y / (clip.y + clip.x - zb * (clip.y - clip.x));
          // 바닥에서 비친 물체까지의 거리만큼 퍼진다. 맞닿은 곳은 또렷하다
          float far = clamp((z - vZ) / z, 0., 1.);
          #ifdef OAK
            float spread = .008 + .17 * far;
          #else
            float spread = .002 + .05 * far;
          #endif
          float lod = log2(max(1., spread * screen.y * .5 * .22));
          vec3 r = vec3(0.); float w = 0.;
          float j = h(gl_FragCoord.xy) - .5;
          for (int i = -4; i <= 4; i++) {
            float t = (float(i) + j) / 4.5, k = exp(-t * t * 2.2);
            r += k * min(textureLod(mirror, s + vec2(t * .12 * spread * (float(i & 1) * 2. - 1.), t * spread), lod).rgb, vec3(3.)); w += k;
          }
          col0 = col0 * (1. - f0 * gloss) + r / w * f0 * gloss;
        }
        gl_FragColor = vec4(col0, 1.);
      }`,
  });

/** 천장의 빛나는 판. 천 뒤의 등이 고르게 퍼져 가운데가 조금 더 밝다 */
export const skyMaterial = (color: THREE.Color, cells: THREE.Vector2) =>
  new THREE.ShaderMaterial({
    uniforms: { color: { value: color }, cells: { value: cells } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform vec3 color; uniform vec2 cells; varying vec2 vUv;
      void main() {
        vec2 g = vUv * cells, f = fract(g); vec2 id = floor(g);
        float v = fract(sin(dot(id, vec2(12.9, 78.2))) * 437.5);
        vec2 e = min(f, 1. - f);
        float edge = smoothstep(0., .3, e.x) * smoothstep(0., .3, e.y);
        gl_FragColor = vec4(color * (.86 + .1 * edge + .05 * v), 1.);
      }`,
  });
