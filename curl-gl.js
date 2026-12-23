// Kitap 3D: WebGL ızgara (mesh) üzerinde gerçek sayfa kıvrımı. Yakalanan sayfa görüntüsü doku olur.
// Model: parmağın tuttuğu nokta P0 → parmağın şimdiki yeri P1. Kıvrım ekseni P0→P1'e diktir; eksenin
// ötesindeki kâğıt yarıçapı R olan silindire sarılır, πR'den sonrası arka yüzü üstte düz yatar.
// Köşeden (eğik) çekişte yarıçap eksen boyunca büyür → konik görünüm; kenar ortasından çekişte silindir.
// Ön yüz: sayfa; arka yüz: kâğıt + aynalı, %7 (karanlıkta %4) sızan yazı. Altta kalan sayfaya yükseklikle yumuşayan gölge.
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
    if (dist < 0.5) return { flat: true, A: { x: W * 4, y: 0 }, u: { x: 1, y: 0 }, R: 1, cone: 0, along0: 0, p1 };
    const u = { x: -dx / dist, y: -dy / dist }; // eksenden serbest kenara doğru
    const R = Math.max(2, Math.min(W * 0.12, dist * 0.18));
    const d0 = Math.max(dist / 2, (dist + PI * R) / 2); // P0, katlanınca P1'e oturur
    const A = { x: P0.x - u.x * d0, y: P0.y - u.y * d0 };
    const cone = Math.min(1, Math.abs(u.y) * 3); // eğim arttıkça koni
    const along0 = (P0.x - A.x) * -u.y + (P0.y - A.y) * u.x; // tutulan noktanın eksen boyunca yeri
    return { flat: false, A, u, R, cone, along0, p1 };
  }

  // Bir kâğıt noktasının dönüşümü (vertex shader'ın JS eşi): {x, y, z, theta}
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

  const VS = `
attribute vec2 aPos;
uniform vec2 uSize; uniform vec2 uA; uniform vec2 uU; uniform float uR; uniform float uCone; uniform float uAlong0; uniform float uFlat;
varying vec2 vUv; varying float vTheta; varying float vD;
void main(){
  vec2 p = aPos * uSize; vUv = aPos;
  vec2 rel = p - uA;
  float d = dot(rel, uU);
  float s = -rel.x*uU.y + rel.y*uU.x;
  vec3 o = vec3(p, 0.0); vTheta = 0.0; vD = d;
  if (d > 0.0 && uFlat < 0.5) {
    float R = uR * (1.0 + uCone * 1.2 * min(1.0, abs(s - uAlong0) / uSize.y));
    float q; float z;
    if (d < 3.14159265 * R) { vTheta = d / R; q = R * sin(vTheta); z = R * (1.0 - cos(vTheta)); }
    else { vTheta = 3.14159265; q = -(d - 3.14159265 * R); z = 2.0 * R; }
    o = vec3(uA + q*uU + s*vec2(-uU.y, uU.x), z);
  }
  gl_Position = vec4(o.x/uSize.x*2.0-1.0, 1.0-o.y/uSize.y*2.0, -o.z/(uSize.x*4.0), 1.0);
}`;
  // Doku koordinatı (vUv) mediump'ta ~10 bit mantisle taşınır: ≥1000 px'lik dokuda texel'ler arası kayar, beyaz harfler karıncalanır.
  // Bu yüzden mümkünse highp; yoksa (eski GPU) mediump'a düşülür.
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex; uniform vec3 uPaper; uniform float uShade; uniform float uHasFront; uniform float uDark;
varying vec2 vUv; varying float vTheta; varying float vD;
void main(){
  // dik kesitte yüzey normali: ön yüz (-sinθ, cosθ); ışık önden, hafif soldan
  vec2 n = vec2(-sin(vTheta), cos(vTheta));
  vec2 L = normalize(vec2(-0.35, 1.0));
  vec3 c; float lit;
  if (gl_FrontFacing) {
    if (uHasFront < 0.5 && vD <= 0.0) discard; // geri çevirme: önceki sayfanın düz kısmı canlı görünür
    c = uHasFront > 0.5 ? texture2D(uTex, vUv).rgb : uPaper;
    lit = dot(n, L);
  } else {
    // arka yüz: kâğıt; aynı uv'den okunan yazı yüz ters döndüğü için aynalı görünür
    vec3 t = uHasFront > 0.5 ? texture2D(uTex, vUv).rgb : uPaper;
    // %18 karışım her iki temada da alttaki sayfanın yazısı gibi sızıyordu (koyuda daha belirgin): %7 / karanlıkta %4
    c = mix(uPaper, t, mix(0.07, 0.04, uDark));
    lit = dot(-n, L);
  }
  float curl = (vTheta > 0.0 && vTheta < 3.1415) ? 1.0 : 0.0;
  float k = mix(1.0, 0.62 + 0.38 * max(lit, 0.0), curl); // oluk içi gölge
  k = 1.0 - (1.0 - k) * uShade;
  vec2 nn = gl_FrontFacing ? n : -n;
  float spec = curl * pow(max(dot(reflect(-L, nn), vec2(0.0, 1.0)), 0.0), 24.0) * (1.0 - uDark) * 0.18; // toplamalı parlama karanlıkta harflerin üstünde pus yapar: kapalı
  gl_FragColor = vec4(c * k + spec, 1.0);
}`;
  // Alttaki sayfa (geri çevirmede yakalanan sayfa) ve düşen gölge: tam ekran dörtgen
  const VS2 = `attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos; gl_Position = vec4(aPos.x*2.0-1.0, 1.0-aPos.y*2.0, 0.999, 1.0); }`;
  const FS2 = `
precision mediump float;
uniform sampler2D uTex; uniform vec2 uSize; uniform vec2 uA; uniform vec2 uU; uniform float uR; uniform float uShadowA; uniform float uUnder; uniform float uFlat;
varying vec2 vUv;
void main(){
  float d = uFlat > 0.5 ? -1.0 : dot(vUv * uSize - uA, uU);
  if (uUnder > 0.5 && d < 0.0) discard; // geri çevirme: eksenin solunda canlı önceki sayfa
  // gölge kıvrımın en dış ucundan (d = R) başlar, yarıçapla (yükseklikle) genişleyip söner
  float sw = uR * 1.6 + uSize.x * 0.05;
  float a = d > uR ? uShadowA * (1.0 - smoothstep(0.0, sw, d - uR)) : (d > 0.0 ? uShadowA : 0.0);
  if (uUnder > 0.5) gl_FragColor = vec4(texture2D(uTex, vUv).rgb * (1.0 - a), 1.0);
  else gl_FragColor = vec4(0.0, 0.0, 0.0, a); // ön çarpılmış alfa: saydam gölge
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
    if (!cv._varakGlLostBound) {
      cv._varakGlLostBound = true;
      cv.addEventListener('webglcontextlost', e => { e.preventDefault(); st = null; });
      cv.addEventListener('webglcontextrestored', () => { st = null; });
    }
    const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true });
    if (!gl) return null;
    // 64×96 ızgara: eğik kıvrımda da kırık görünmez, telefonda 60 fps rahat (12k üçgen)
    const NX = 64, NY = 96, v = [], idx = [];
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
      u1: loc(p1, ['uSize', 'uA', 'uU', 'uR', 'uCone', 'uAlong0', 'uFlat', 'uPaper', 'uShade', 'uHasFront', 'uDark', 'uTex']),
      u2: loc(p2, ['uSize', 'uA', 'uU', 'uR', 'uShadowA', 'uUnder', 'uFlat', 'uTex']),
      a1: gl.getAttribLocation(p1, 'aPos'), a2: gl.getAttribLocation(p2, 'aPos'),
    };
    return st;
  }

  const rgb = c => (String(c).match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(x => +x / 255);

  // o: { cv, W, H, f, dir, img, ready, paper, shade, p0y, dy }
  // f: W (düz) → -W (çevrilmiş); parmağın x'i = f, y'si p0y'den dy kadar uzakta (sayfa düzleşince dy söner).
  // Hata olursa false döner; çağıran Kitap 2'ye geçer, çevirme yarıda takılmaz.
  function draw(o) {
    try { return drawGL(o); } catch { return false; }
  }
  function drawGL(o) {
    const S = init(o.cv);
    if (!S || S.gl.isContextLost()) return false; // bağlam kaybında çizim boş kalmasın, Kitap 2'ye geç
    const { gl } = S, { W, H } = o;
    if (o.img && S.img !== o.img) { // tek doku nesnesi yeniden doldurulur: eski görüntü bellekte birikmez
      gl.bindTexture(gl.TEXTURE_2D, S.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, o.img);
      S.img = o.img;
    }
    const py = o.p0y == null ? H * 0.5 : o.p0y;
    const g = geom({ x: W, y: py }, { x: o.f, y: py + (o.dy || 0) * Math.min(1, Math.max(0, (W - o.f) / W)) }, W, H);
    const paper = rgb(o.paper), shade = Math.min(1.4, o.shade || 1);
    const back = o.dir === 'p';
    gl.viewport(0, 0, o.cv.width, o.cv.height);
    if (o.ready) gl.clearColor(0, 0, 0, 0); else gl.clearColor(paper[0], paper[1], paper[2], 1);
    gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex);

    // 1) alttaki sayfa / düşen gölge; sayfa sol kenara varınca gölge söner
    const fade = Math.max(0, Math.min(1, (o.f + W) / (W * 0.3)));
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(S.p2);
    gl.uniform2f(S.u2.uSize, W, H); gl.uniform2f(S.u2.uA, g.A.x, g.A.y); gl.uniform2f(S.u2.uU, g.u.x, g.u.y);
    gl.uniform1f(S.u2.uR, g.R); gl.uniform1f(S.u2.uShadowA, 0.32 * shade * fade);
    gl.uniform1f(S.u2.uUnder, back && o.img ? 1 : 0); gl.uniform1f(S.u2.uFlat, g.flat ? 1 : 0); gl.uniform1i(S.u2.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.quad);
    gl.enableVertexAttribArray(S.a2); gl.vertexAttribPointer(S.a2, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2) kıvrılan sayfa
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
    gl.useProgram(S.p1);
    gl.uniform2f(S.u1.uSize, W, H); gl.uniform2f(S.u1.uA, g.A.x, g.A.y); gl.uniform2f(S.u1.uU, g.u.x, g.u.y);
    gl.uniform1f(S.u1.uR, g.R); gl.uniform1f(S.u1.uCone, g.cone); gl.uniform1f(S.u1.uAlong0, g.along0); gl.uniform1f(S.u1.uFlat, g.flat ? 1 : 0);
    gl.uniform3f(S.u1.uPaper, paper[0], paper[1], paper[2]); gl.uniform1f(S.u1.uShade, shade);
    gl.uniform1f(S.u1.uHasFront, back || !o.img ? 0 : 1); gl.uniform1f(S.u1.uDark, (o.shade || 1) > 1 ? 1 : 0); gl.uniform1i(S.u1.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.ibuf);
    gl.enableVertexAttribArray(S.a1); gl.vertexAttribPointer(S.a1, 2, gl.FLOAT, false, 0, 0);
    gl.drawElements(gl.TRIANGLES, S.n, gl.UNSIGNED_SHORT, 0);
    return true;
  }

  // Ayar/tema değişince ya da çevirme bitince doku boşaltılır (büyük ekran görüntüsü GPU'da kalmasın).
  function release() {
    if (!st) return;
    const { gl } = st;
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    st.img = null;
  }

  window.VarakCurlGL = { geom, deform, draw, release, shaders: { FS } };
})();
