// Yaprak 3D: Google Play Kitaplar tarzı W.D. Hong / Caligari 3D sayfa kıvrımı (WebGL, 60 FPS).
// Yakalanan aktif sayfa görüntüsü çift yüzlü doku olur:
//  - Ön yüz: tam netlikte aktif sayfa + 3D yüzey aydınlatması + katlanan kanadın kendi ön yüzüne düşürdüğü gölge.
//  - Arka yüz: hafif mat kâğıt tonu + yatayda aynalanmış, %18 opaklıkta arkadan sızan metin.
//  - Alt katman: alttaki yeni sayfaya yükseklikle (R) genişleyip yumuşayan düşen gölge.
// Geometri: P0 (tutulan nokta) → P1 (parmak). Kıvrım ekseni P0→P1'e diktir; eksenin ötesi
// yarıçapı R olan silindire/koniye sarılır, πR'den sonrası arka yüzü üstte düz yatar.
// Perspektif: z=0 düzlemi piksel-birebir yerinde kalır, z>0 yükseldikçe kameraya doğru 3B büyür.
(function () {
  const PI = Math.PI;

  // Saf geometri (testlerde de kullanılır). P0: kâğıt üzerindeki tutulan nokta, P1: parmak. Ekran px, y aşağı.
  function geom(P0, P1, W, H) {
    // Cilt sınırı: kâğıt sol kenardan kopamaz → P1, cilt noktasına (0, P0.y) P0 kadar uzakta kalır.
    const S = { x: 0, y: P0.y };
    const rMax = Math.abs(P0.x - S.x);
    let vx = P1.x - S.x, vy = P1.y - S.y;
    const r = Math.hypot(vx, vy);
    if (r > rMax && r > 0) { vx *= rMax / r; vy *= rMax / r; }
    const p1 = { x: S.x + vx, y: S.y + vy };
    const dx = p1.x - P0.x, dy = p1.y - P0.y, dist = Math.hypot(dx, dy);
    if (dist < 0.5) {
      return { flat: true, A: { x: W * 4, y: 0 }, u: { x: 1, y: 0 }, R: 1, cone: 0, along0: 0, backReach: 0, p1 };
    }
    const u = { x: -dx / dist, y: -dy / dist }; // eksenden serbest kenara doğru birim vektör
    const R = Math.max(2, Math.min(W * 0.125, dist * 0.18));
    const d0 = Math.max(dist / 2, (dist + PI * R) / 2); // P0 katlanınca tam P1'e oturur
    const A = { x: P0.x - u.x * d0, y: P0.y - u.y * d0 };
    const cone = Math.min(1, Math.abs(u.y) * 3.0); // eğim arttıkça konik deformasyon
    const along0 = (P0.x - A.x) * -u.y + (P0.y - A.y) * u.x; // tutulan noktanın eksen boyunca yeri
    // Arka kanadın eksenin soluna (d < 0) uzandığı yaklaşık mesafe (ön yüze düşen gölge için)
    const backReach = Math.max(0, d0 - PI * R);
    return { flat: false, A, u, R, cone, along0, backReach, p1 };
  }

  // Bir kâğıt noktasının 3D dönüşümü (vertex shader'ın JS eşi): {x, y, z, theta}
  function deform(x, y, g, H) {
    const px = x - g.A.x, py = y - g.A.y;
    const d = px * g.u.x + py * g.u.y;
    const s = -px * g.u.y + py * g.u.x;
    if (d <= 0 || g.flat) return { x, y, z: 0, theta: 0 };
    const R = g.R * (1 + g.cone * 1.2 * Math.min(1, Math.abs(s - g.along0) / H));
    let q, z, th;
    if (d < PI * R) { th = d / R; q = R * Math.sin(th); z = R * (1 - Math.cos(th)); }
    else { th = PI; q = -(d - PI * R); z = 2 * R; }
    return { x: g.A.x + q * g.u.x - s * g.u.y, y: g.A.y + q * g.u.y + s * g.u.x, z, theta: th };
  }

  const PREC = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
  const VS = PREC + `
attribute vec2 aPos;
uniform vec2 uSize;
uniform vec2 uA;
uniform vec2 uU;
uniform float uR;
uniform float uCone;
uniform float uAlong0;
uniform float uFlat;
varying vec2 vUv;
varying float vTheta;
varying float vD;
varying float vR;
void main(){
  vec2 p = aPos * uSize;
  vUv = aPos;
  vec2 rel = p - uA;
  float d = dot(rel, uU);
  float s = -rel.x * uU.y + rel.y * uU.x;
  vec3 o = vec3(p, 0.0);
  vTheta = 0.0;
  vD = d;
  vR = uR;
  if (d > 0.0 && uFlat < 0.5) {
    float R = uR * (1.0 + uCone * 1.2 * min(1.0, abs(s - uAlong0) / uSize.y));
    vR = R;
    float q; float z;
    if (d < 3.14159265 * R) {
      vTheta = d / R;
      q = R * sin(vTheta);
      z = R * (1.0 - cos(vTheta));
    } else {
      vTheta = 3.14159265;
      q = -(d - 3.14159265 * R);
      z = 2.0 * R;
    }
    o = vec3(uA + q * uU + s * vec2(-uU.y, uU.x), z);
  }
  // Gerçek 3D perspektif: z=0 iken w=1 (piksel birebir), z>0 kameraya yaklaştıkça hafif büyür.
  vec2 ndc = vec2(o.x / uSize.x * 2.0 - 1.0, 1.0 - o.y / uSize.y * 2.0);
  float camZ = uSize.x * 3.4;
  float wClip = max(0.35, 1.0 - o.z / camZ);
  gl_Position = vec4(ndc, -o.z / camZ, wClip);
}`;

  const FS = PREC + `
uniform sampler2D uTex;
uniform vec3 uPaper;
uniform vec2 uU;
uniform float uShade;
uniform float uHasFront;
uniform float uDark;
uniform float uFlat;
uniform float uBackReach;
uniform float uFade;
varying vec2 vUv;
varying float vTheta;
varying float vD;
varying float vR;
void main(){
  // 3D yüzey normali: silindir/koni eksenine dik yönde kıvrılan normal
  vec3 n3 = normalize(vec3(-sin(vTheta) * uU.x, -sin(vTheta) * uU.y, cos(vTheta)));
  vec3 L = normalize(vec3(-0.32, -0.22, 0.92));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 c;
  vec3 nn;
  if (gl_FrontFacing) {
    if (uHasFront < 0.5 && vD <= 0.0) discard; // geri çevirme: önceki sayfanın düz kısmı canlı görünür
    c = uHasFront > 0.5 ? texture2D(uTex, vUv).rgb : uPaper;
    nn = n3;
  } else {
    // Arka yüz: hafif mat kâğıt tonu + aynalanmış, %18 opaklıkta arkadan sızan metin
    vec3 t = uHasFront > 0.5 ? texture2D(uTex, vUv).rgb : uPaper;
    vec3 backPaper = uPaper * (1.0 - 0.035 * (1.0 - uDark));
    c = mix(backPaper, t, 0.18);
    nn = -n3;
  }
  float curl = (vTheta > 0.001 && vTheta < 3.1410) ? 1.0 : 0.0;
  float ndl = max(dot(nn, L), 0.0);
  // Oluk içi ortam gölgesi (ambient occlusion); geri çevirmede kıvrım sırtı daha belirgin
  float aoBase = uHasFront < 0.5 ? 0.50 : 0.58;
  float k = mix(1.0, aoBase + (1.0 - aoBase) * ndl, curl);
  // Katlanan arka kanadın kendi ön yüzüne (d <= 0) düşürdüğü yumuşak gölge
  if (gl_FrontFacing && vD <= 0.0 && uFlat < 0.5 && uFade > 0.001) {
    float distLeft = -vD;
    float crease = exp(-distLeft / max(4.0, vR * 0.55)) * 0.16;
    float flap = uBackReach > 1.0
      ? (1.0 - smoothstep(uBackReach * 0.6, uBackReach + vR * 1.15, distLeft)) * 0.13
      : 0.0;
    k *= 1.0 - min(0.28, (crease + flap) * uFade);
  }
  k = 1.0 - (1.0 - k) * uShade;
  // Kıvrım sırtında Blinn-Phong yumuşak kâğıt parıltısı
  vec3 H = normalize(L + V);
  float spec = curl * pow(max(dot(nn, H), 0.0001), 28.0) * (0.16 - 0.10 * uDark);
  gl_FragColor = vec4(c * k + spec, 1.0);
}`;

  // Alttaki sayfa (geri çevirmede yakalanan sayfa) ve kıvrımın altına düşen yumuşak gölge
  const VS2 = PREC + `attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos; gl_Position = vec4(aPos.x*2.0-1.0, 1.0-aPos.y*2.0, 0.999, 1.0); }`;
  const FS2 = PREC + `
uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec2 uA;
uniform vec2 uU;
uniform float uR;
uniform float uCone;
uniform float uAlong0;
uniform float uShadowA;
uniform float uUnder;
uniform float uFlat;
varying vec2 vUv;
void main(){
  vec2 rel = vUv * uSize - uA;
  float d = uFlat > 0.5 ? -1.0 : dot(rel, uU);
  if (uUnder > 0.5 && d < 0.0) discard; // geri çevirme: eksenin solunda canlı önceki sayfa
  float s = -rel.x * uU.y + rel.y * uU.x;
  float R = uR * (1.0 + uCone * 1.2 * min(1.0, abs(s - uAlong0) / uSize.y));
  // Gölge kıvrımın en dış ucundan (d = R) başlar, yükseklikle (R) genişleyip yumuşakça söner
  float sw = R * 1.85 + uSize.x * 0.055;
  float tSh = max(0.0, 1.0 - smoothstep(0.0, sw, d - R));
  float a = d > R ? uShadowA * (tSh > 0.0001 ? pow(tSh, 1.35) : 0.0) : (d > 0.0 ? uShadowA : 0.0);
  if (uUnder > 0.5) gl_FragColor = vec4(texture2D(uTex, vUv).rgb * (1.0 - a), 1.0);
  else gl_FragColor = vec4(0.0, 0.0, 0.0, a); // ön çarpılmış alfa: saydam düşen gölge
}`;

  let st = null;

  function sh(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function prog(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  function init(cv) {
    if (st && st.cv === cv) return st;
    const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: 'high-performance' });
    if (!gl) return null;
    if (!cv.__varakPlayGlHooked) {
      cv.__varakPlayGlHooked = true;
      cv.addEventListener('webglcontextlost', e => { e.preventDefault(); st = null; }, false);
      cv.addEventListener('webglcontextrestored', () => { st = null; }, false);
    }
    // 48×64 ızgara (6.144 üçgen): eğik konik kıvrımda pürüzsüz, mobilde 60 FPS kilitli
    const NX = 48, NY = 64, v = [], idx = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) v.push(i / NX, j / NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    const ibuf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const p1 = prog(gl, VS, FS), p2 = prog(gl, VS2, FS2);
    const loc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
    st = {
      gl, cv, p1, p2, buf, ibuf, n: idx.length, quad, tex, img: null,
      u1: loc(p1, ['uSize', 'uA', 'uU', 'uR', 'uCone', 'uAlong0', 'uFlat', 'uPaper', 'uShade', 'uHasFront', 'uDark', 'uBackReach', 'uFade', 'uTex']),
      u2: loc(p2, ['uSize', 'uA', 'uU', 'uR', 'uCone', 'uAlong0', 'uShadowA', 'uUnder', 'uFlat', 'uTex']),
      a1: gl.getAttribLocation(p1, 'aPos'), a2: gl.getAttribLocation(p2, 'aPos'),
    };
    return st;
  }

  const rgb = c => (String(c).match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(x => +x / 255);

  // o: { cv, W, H, f, dir, img, ready, paper, shade, p0y, dy }
  // Hata olursa false döner; çağıran Kitap 2'ye geçer, çevirme yarıda takılmaz.
  function draw(o) {
    try { return drawGL(o); } catch { return false; }
  }
  function drawGL(o) {
    const S = init(o.cv);
    if (!S || S.gl.isContextLost()) return false;
    const { gl } = S, { W, H } = o;
    if (o.img && S.img !== o.img) {
      gl.bindTexture(gl.TEXTURE_2D, S.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, o.img);
      S.img = o.img;
    }
    const py = o.p0y == null ? H * 0.5 : o.p0y;
    // Köşeden (alt/üst %28) tutulduğunda parmak yatay kalsa bile hafif doğal konik eğim ekle
    const edgeOffset = (py - H * 0.5) / (H * 0.5); // -1 (üst) .. +1 (alt)
    const cornerTilt = Math.abs(edgeOffset) > 0.44 ? -Math.sign(edgeOffset) * (Math.abs(edgeOffset) - 0.44) * H * 0.14 : 0;
    const progress = Math.min(1, Math.max(0, (W - o.f) / W));
    const effDy = ((o.dy || 0) + cornerTilt) * progress * (1 - 0.35 * Math.max(0, (progress - 0.65) / 0.35));
    const g = geom({ x: W, y: py }, { x: o.f, y: py + effDy }, W, H);
    const paper = rgb(o.paper), shade = Math.min(1.4, o.shade || 1);
    const back = o.dir === 'p';
    gl.viewport(0, 0, o.cv.width, o.cv.height);
    if (o.ready) gl.clearColor(0, 0, 0, 0); else gl.clearColor(paper[0], paper[1], paper[2], 1);
    gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex);

    // 1) alttaki sayfa / düşen gölge; sayfa sol kenara varınca gölge yumuşakça söner
    const fade = Math.max(0, Math.min(1, (o.f + W) / (W * 0.3)));
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(S.p2);
    gl.uniform2f(S.u2.uSize, W, H); gl.uniform2f(S.u2.uA, g.A.x, g.A.y); gl.uniform2f(S.u2.uU, g.u.x, g.u.y);
    gl.uniform1f(S.u2.uR, g.R); gl.uniform1f(S.u2.uCone, g.cone); gl.uniform1f(S.u2.uAlong0, g.along0);
    gl.uniform1f(S.u2.uShadowA, 0.34 * shade * fade);
    gl.uniform1f(S.u2.uUnder, back && o.img ? 1 : 0); gl.uniform1f(S.u2.uFlat, g.flat ? 1 : 0); gl.uniform1i(S.u2.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.quad);
    gl.enableVertexAttribArray(S.a2); gl.vertexAttribPointer(S.a2, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2) kıvrılan 3D sayfa (ön + arka yüz)
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
    gl.useProgram(S.p1);
    gl.uniform2f(S.u1.uSize, W, H); gl.uniform2f(S.u1.uA, g.A.x, g.A.y); gl.uniform2f(S.u1.uU, g.u.x, g.u.y);
    gl.uniform1f(S.u1.uR, g.R); gl.uniform1f(S.u1.uCone, g.cone); gl.uniform1f(S.u1.uAlong0, g.along0); gl.uniform1f(S.u1.uFlat, g.flat ? 1 : 0);
    gl.uniform3f(S.u1.uPaper, paper[0], paper[1], paper[2]); gl.uniform1f(S.u1.uShade, shade);
    gl.uniform1f(S.u1.uHasFront, back || !o.img ? 0 : 1); gl.uniform1f(S.u1.uDark, (o.shade || 1) > 1 ? 1 : 0);
    gl.uniform1f(S.u1.uBackReach, g.backReach); gl.uniform1f(S.u1.uFade, fade); gl.uniform1i(S.u1.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.ibuf);
    gl.enableVertexAttribArray(S.a1); gl.vertexAttribPointer(S.a1, 2, gl.FLOAT, false, 0, 0);
    gl.drawElements(gl.TRIANGLES, S.n, gl.UNSIGNED_SHORT, 0);
    return true;
  }

  function release() {
    if (!st) return;
    const { gl } = st;
    if (!gl.isContextLost()) {
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    }
    st.img = null;
  }

  window.VarakPlayCurl = { geom, deform, draw, release };
})();
