const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = x => Math.min(1, Math.max(0, x));
const smooth = x => (x = clamp(x), x * x * (3 - 2 * x));

/* ---------- Hero: prints the artwork in four passes, then offers a loupe ---------- */
const FRAG = `
precision highp float;
uniform sampler2D art;
uniform vec2 res;
uniform vec4 pass;     // how far down the sheet each plate has printed: C M Y K
uniform vec4 shift;    // misregistration per plate, px
uniform float dots, dpr;
uniform vec3 loupe;    // x, y, radius in px

vec4 sep(vec2 q) {
  vec3 c = texture2D(art, q / res).rgb;
  float k = 1. - max(c.r, max(c.g, c.b));
  k *= k;                // keeps black out of the midtones so the colour dots show
  return vec4((1. - c - k) / max(1. - k, .001), k);
}
float dot_(vec2 q, float v, float a, float cell, float zoom) {
  q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q / cell;
  float r = sqrt(v) * .72, aa = .8 / (cell * zoom);
  return smoothstep(r + aa, r - aa, length(fract(q) - .5)) * step(.004, v);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  float d = distance(px, loupe.xy);
  float inside = step(d, loupe.z);
  float zoom = mix(1., 3.4, inside);
  vec2 q = mix(px, loupe.xy + (px - loupe.xy) / 3.4, inside);
  float cell = mix(7., 4.5, inside) * dpr;

  vec4 v = vec4(sep(q + vec2(shift.x, shift.x * .4)).x, sep(q + vec2(shift.y, -shift.y * .5)).y,
                sep(q + vec2(shift.z * .3, shift.z)).z, sep(q + vec2(shift.w, 0.)).w);
  vec4 h = vec4(dot_(q, v.x, .262, cell, zoom), dot_(q, v.y, 1.309, cell, zoom),
                dot_(q, v.z, 0., cell, zoom), dot_(q, v.w, .785, cell, zoom));
  v = mix(v, h, max(dots, inside));

  vec4 edge = pass * (res.y + 12. * dpr) - px.y;
  vec4 moving = step(pass, vec4(.999)) * step(vec4(.001), pass);
  v = mix(v, vec4(1.), step(edge, vec4(5. * dpr)) * moving) * step(0., edge);

  vec3 exact = (1. - v.xyz) * (1. - v.w);
  vec3 inks = mix(vec3(1.), vec3(0., .63, .88), v.x) * mix(vec3(1.), vec3(.9, .02, .46), v.y)
            * mix(vec3(1.), vec3(1., .87, .1), v.z) * mix(vec3(1.), vec3(.09, .075, .22), v.w);
  vec3 col = mix(exact, inks, max(dots, inside));
  float ring = smoothstep(loupe.z - dpr, loupe.z, d) * smoothstep(loupe.z + 7. * dpr, loupe.z + 6. * dpr, d) * step(1., loupe.z);
  col *= 1. - .25 * inside * smoothstep(loupe.z * .8, loupe.z, d);
  gl_FragColor = vec4(mix(col, vec3(.09, .075, .22), ring), 1.);
}`;

function press() {
  const sheet = document.querySelector('.sheet'), svg = sheet.querySelector('.art'), canvas = sheet.querySelector('canvas');
  const showArt = () => { svg.style.opacity = 1; canvas.remove(); };
  const gl = canvas.getContext('webgl', { alpha: true });
  if (!gl) return showArt();

  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return showArt();
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
  const u = n => gl.getUniformLocation(prog, n);
  const U = { res: u('res'), pass: u('pass'), shift: u('shift'), dots: u('dots'), dpr: u('dpr'), loupe: u('loupe') };

  let dpr = 1, start = null, seen = true, ready = false, mouse = null, at = null, frame = 0;

  async function load() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(sheet.clientWidth * dpr), h = Math.round(sheet.clientHeight * dpr);
    svg.setAttribute('viewBox', w < h ? '1060 -450 540 1450' : '0 0 1600 1000'); // portrait: more sky above the mill for the headline
    const copy = svg.cloneNode(true);
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); copy.setAttribute('width', w); copy.setAttribute('height', h);
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
    await img.decode();
    const flat = Object.assign(document.createElement('canvas'), { width: w, height: h });
    flat.getContext('2d').drawImage(img, 0, 0, w, h);
    canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, flat);
    ready = true; kick();
  }
  function draw(now) {
    frame = 0;
    if (!ready) return;
    start ??= now;
    const t = still ? 99 : (now - start) / 1000, w = canvas.width, h = canvas.height;
    const plate = t0 => smooth((t - t0) / 1.15), settle = 1 - smooth((t - 2.5) / .7);
    const small = sheet.clientWidth < 700;
    const home = { x: w * (small ? .7 : .85) + Math.sin(t * .5) * w * .05, y: h * (small ? .62 : .44) + Math.cos(t * .37) * h * .06 };
    const to = mouse || home;
    at = at ? { x: at.x + (to.x - at.x) * .12, y: at.y + (to.y - at.y) * .12 } : home;
    gl.uniform2f(U.res, w, h); gl.uniform1f(U.dpr, dpr);
    gl.uniform4f(U.pass, plate(1.2), plate(.7), plate(.2), plate(1.7));
    gl.uniform4f(U.shift, 14 * dpr * settle, -12 * dpr * settle, 9 * dpr * settle, 0);
    gl.uniform1f(U.dots, 1 - smooth((t - 2.8) / .8));
    gl.uniform3f(U.loupe, at.x, at.y, (small ? 58 : 105) * dpr * smooth((t - 3.3) / .6));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!still && seen) kick();
  }
  const kick = () => { frame ||= requestAnimationFrame(draw); };

  if (!still) {
    sheet.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      const r = sheet.getBoundingClientRect();
      mouse = { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
    });
    sheet.addEventListener('pointerleave', () => { mouse = null; });
  }
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) kick(); }).observe(sheet);
  let wait; new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(() => load().catch(showArt), ready ? 150 : 0); }).observe(sheet);
  canvas.addEventListener('webglcontextlost', showArt);
}

/* ---------- Pull-back: one camera move through five framings ---------- */
const STOPS = [[578, 1118, 84, 68], [580, 1098, 170, 92], [540, 1055, 395, 140], [520, 715, 680, 490], [150, -330, 2000, 1950]]; // x y w h, tenths of an inch

function camera(p) {
  const leg = clamp(p) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(leg));
  const a = STOPS[i], b = STOPS[i + 1], f = smooth((leg - i - .18) / .64);
  const w = a[2] * (b[2] / a[2]) ** f;             // constant-rate zoom
  const s = (w - a[2]) / (b[2] - a[2]);            // keeps the pivot fixed while zooming
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, w, a[3] + (b[3] - a[3]) * s];
}
console.assert(STOPS.every((r, i) => camera(i / (STOPS.length - 1)).every((v, j) => Math.abs(v - r[j]) < 1e-6)), 'camera must land on every stop');

function pullBack() {
  if (still) return;
  const track = document.querySelector('.track'), stage = track.querySelector('.stage'), street = track.querySelector('.street');
  const items = [...track.querySelectorAll('.stops li')];
  let cur = null, frame = 0;
  const target = () => clamp((64 - track.getBoundingClientRect().top) / (track.offsetHeight - stage.offsetHeight));
  function tick() {
    const to = target();
    cur = cur === null || Math.abs(to - cur) < .0004 ? to : cur + (to - cur) * .14;
    street.setAttribute('viewBox', camera(cur).map(v => v.toFixed(3)).join(' '));
    const leg = cur * (STOPS.length - 1), on = Math.round(leg);
    items.forEach((li, i) => { li.classList.toggle('on', i === on); li.style.setProperty('--fill', clamp(leg - i + .5)); });
    frame = cur === to ? 0 : requestAnimationFrame(tick);
  }
  const kick = () => { frame ||= requestAnimationFrame(tick); };
  addEventListener('scroll', kick, { passive: true }); addEventListener('resize', kick);
  tick();
}

/* ---------- Quote form ---------- */
function quote() {
  const form = document.querySelector('form'), f = form.elements;
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href="#quote"]'); if (!a) return;
    if (a.dataset.product) f.Product.value = a.dataset.product;
    if (a.dataset.for) f.For.value = a.dataset.for;
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const body = [...new FormData(form)].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\r\n');
    location.href = `${form.getAttribute('action')}?subject=${encodeURIComponent('Quote request: ' + f.Product.value)}&body=${encodeURIComponent(body)}`;
    form.querySelector('[role=status]').textContent = `Your email app should open now. If it doesn't, write to ${form.getAttribute('action').slice(7)}.`;
  });
}

press(); pullBack(); quote();
