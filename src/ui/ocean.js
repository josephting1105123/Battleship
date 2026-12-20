// Full-screen WebGL sea behind the UI, seen from straight above. Falls back to a CSS background.
//
// The surface is a sum of directional waves. Each octave has a sharpened crest
// (exp(sin - 1)), a higher frequency, a lower amplitude and its own deep-water
// speed. Later octaves sample the field at a position pushed by the earlier
// octaves' slope, so crests bunch and no regular grid shows. Height and slope
// come out of the same loop, so the field is evaluated once per pixel.
//
// All sizes are in CSS pixels, so the sea looks the same on every screen.

const TAU = Math.PI * 2;
const OCTAVES = 12;
const LONGEST = 160; // CSS px
const FREQ_STEP = 1.3; // shortest wave = 160 / 1.3^11, about 9 CSS px
const AMP_STEP = 0.68;
const SPREAD = Math.PI / 3; // directions within 60 degrees either side of the wind
const WIND = 0.62; // radians
const GRAVITY = 4; // deep water: omega = sqrt(g * k)
const PERIOD = 480; // seconds. Every phase makes whole turns per period, so time wraps with no jump

const VERT = `
attribute vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;      // canvas size in device pixels
uniform float uPx;      // device pixels per CSS pixel
uniform float uTime;    // seconds, wrapped to [0, ${PERIOD.toFixed(1)})
uniform vec4 uWave[${OCTAVES}]; // direction.xy, wavenumber (rad per CSS px), angular speed

const float TAU = 6.2831853;
const float PERIOD = ${PERIOD.toFixed(1)};

void main() {
  vec2 px = gl_FragCoord.xy / uPx;
  float tw = uTime * TAU / PERIOD;

  // Very slow, very large patches (wind gusts): they change wave height and brightness.
  float gust = 0.5
    + 0.25 * sin(dot(px, vec2(0.80, 0.60)) * (TAU / 760.0) + tw)
    + 0.25 * sin(dot(px, vec2(-0.50, 0.87)) * (TAU / 980.0) - 2.0 * tw + 1.7);
  float gain = mix(0.72, 1.18, gust);

  vec2 q = px;
  vec2 grad = vec2(0.0);
  float h = 0.0;
  float fine = 0.0;
  float amp = 1.0;
  float sumAmp = 0.0;
  float sumFine = 0.0;

  for (int i = 0; i < ${OCTAVES}; i++) {
    vec4 w = uWave[i];
    float fi = float(i);
    float ph = dot(q, w.xy) * w.z + w.w * uTime + fi * (2.1 + 0.7 * fi);
    float e = exp(sin(ph) - 1.0);
    float de = e * cos(ph);
    float a = amp * gain;
    float boost = (i >= 3 && i <= 7) ? 1.7 : 1.0; // mid-size waves (about 25-70 CSS px) carry the pattern
    h += a * e;
    grad += a * boost * w.z * de * w.xy;
    if (i >= 5) { fine += a * e; sumFine += amp; }
    sumAmp += amp;
    // push the sampling point along the wave so later octaves see bunched crests
    q += w.xy * (de * a * 0.07 / w.z);
    amp *= ${AMP_STEP.toFixed(2)};
  }

  float hn = h / (sumAmp * gain);
  float fn = fine / (sumFine * gain);
  vec3 n = normalize(vec3(-grad * (40.0 / (sumAmp * gain)), 1.0));

  // Water colour: deep blue-green, darker in the troughs.
  vec3 trough = vec3(0.0275, 0.0824, 0.1176);
  vec3 deep = vec3(0.0588, 0.1647, 0.2275);
  vec3 steel = vec3(0.176, 0.310, 0.388);
  vec3 col = mix(trough, deep, smoothstep(0.15, 0.75, hn) * 0.6 + 0.4);

  // Slopes that face the (overcast) sky pick up a muted steel blue.
  vec2 sky = normalize(vec2(-0.45, 0.89));
  float facing = clamp(0.5 + 2.4 * dot(n.xy, sky), 0.0, 1.0);
  float tilt = smoothstep(0.0, 0.40, 1.0 - n.z);
  col = mix(col, steel, facing * tilt * 0.85);
  col *= mix(0.93, 1.05, gust);
  col = min(col, steel);

  // Sparse sun glints: only where a sharp crest tilts the right way.
  vec3 sun = normalize(vec3(-0.40, 0.55, 0.73));
  vec3 hv = normalize(sun + vec3(0.0, 0.0, 1.0));
  float spec = max(dot(n, hv), 0.0);
  float crest = smoothstep(0.50, 0.82, fn);
  float glint = smoothstep(0.9940, 0.9992, spec) * crest;
  col = mix(col, vec3(0.62, 0.70, 0.74), glint * 0.55);

  // Gentle edge falloff, at most 16 percent.
  vec2 q2 = gl_FragCoord.xy / uRes - 0.5;
  col *= 1.0 - 0.16 * smoothstep(0.30, 0.80, length(q2));

  // One level of dither so the dark gradients do not band.
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(col + (dither - 0.5) / 255.0, 1.0);
}
`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`shader: ${log}`);
  }
  return shader;
}

/** Per-octave wave table: direction, wavenumber and angular speed (whole turns per PERIOD). */
function waveTable() {
  const table = new Float32Array(OCTAVES * 4);
  let k = TAU / LONGEST;
  for (let i = 0; i < OCTAVES; i++) {
    const s = Math.sin(i * 2.399 + 0.6);
    const angle = WIND + SPREAD * s * Math.abs(s); // most waves near the wind, a few out to 60 degrees
    const turns = Math.max(1, Math.round((Math.sqrt(GRAVITY * k) * PERIOD) / TAU));
    table.set([Math.cos(angle), Math.sin(angle), k, (TAU * turns) / PERIOD], i * 4);
    k *= FREQ_STEP;
  }
  return table;
}

const FRAME_MS = 1000 / 30; // frame cap
const WINDOW = 20; // drawn frames per speed check
const SLOW_MS = 50; // median gap above this is too slow
const SETTLE = 2; // frames ignored after a start, resume, resize or scale change

/** Starts the ocean. Returns a stop function. Never throws. */
export function startOcean(canvas) {
  const fallback = () => {
    document.body.classList.add('no-webgl');
    canvas.hidden = true;
  };

  let gl = null;
  try {
    gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  } catch {
    gl = null;
  }
  if (!gl) { fallback(); return () => {}; }

  let uRes;
  let uPx;
  let uTime;
  try {
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    if (!precision || precision.precision === 0) throw new Error('no highp');
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link failed');
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    uRes = gl.getUniformLocation(program, 'uRes');
    uPx = gl.getUniformLocation(program, 'uPx');
    uTime = gl.getUniformLocation(program, 'uTime');
    gl.uniform4fv(gl.getUniformLocation(program, 'uWave'), waveTable());
  } catch {
    fallback();
    return () => {};
  }

  // Render scales, best first. The sea only ever steps down within a session.
  // devicePixelRatio is read on every resize, so browser zoom and a move to another monitor are followed.
  const CAPS = [1.25, 0.9, 0.6];
  const scaleAt = (l) => Math.min(window.devicePixelRatio || 1, CAPS[l]);
  let level = 0;

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frameId = 0;
  let running = false;
  let stopped = false;
  let frozen = false; // too slow even at the lowest scale: a still sea
  let simTime = 0; // seconds, wrapped to PERIOD
  let lastDrawn = 0; // rAF time of the last drawn frame, 0 after a gap
  let settle = SETTLE;
  const gaps = [];
  let stepMedian = 0; // median gap that caused the latest step-down, 0 until one happens

  function resize() {
    const scale = scaleAt(level);
    const w = Math.max(1, Math.round(window.innerWidth * scale));
    const hgt = Math.max(1, Math.round(window.innerHeight * scale));
    if (canvas.width !== w || canvas.height !== hgt) {
      canvas.width = w;
      canvas.height = hgt;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function draw() {
    if (gl.isContextLost()) return;
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uPx, canvas.width / Math.max(1, window.innerWidth));
    gl.uniform1f(uTime, simTime);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Called once per drawn frame; steps the scale down, then freezes, when frames are slow. */
  function judge(gap) {
    if (settle > 0) { settle--; return; }
    gaps.push(gap);
    const total = gaps.reduce((a, b) => a + b, 0);
    if (gaps.length < WINDOW && !(gaps.length >= 6 && total > 1500)) return;
    const sorted = gaps.slice().sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    gaps.length = 0;
    const before = stepMedian;
    stepMedian = 0;
    if (median <= SLOW_MS) return;
    let next = level + 1;
    while (next < CAPS.length && scaleAt(next) >= scaleAt(level)) next++;
    if (next < CAPS.length) {
      stepMedian = median;
      level = next;
      settle = SETTLE;
      resize();
      draw();
    } else if (before && median < before * 0.8) {
      // Freeze only if the step just taken made frames faster; a throttled rAF stays as slow.
      // (At dpr 0.6 or below there is no step to compare, so the sea never freezes.)
      frozen = true;
      pause();
    }
  }

  function loop(now) {
    if (!running) return;
    frameId = requestAnimationFrame(loop);
    if (lastDrawn && now - lastDrawn < FRAME_MS - 3) return;
    const gap = lastDrawn ? now - lastDrawn : 0;
    lastDrawn = now;
    simTime = (simTime + Math.min(gap, 100) / 1000) % PERIOD;
    draw();
    judge(gap);
  }

  function begin() {
    if (running || stopped || frozen) return;
    if (motion.matches) {
      resize();
      draw();
      return;
    }
    running = true;
    lastDrawn = 0;
    settle = SETTLE;
    gaps.length = 0;
    frameId = requestAnimationFrame(loop);
  }

  function pause() {
    running = false;
    cancelAnimationFrame(frameId);
  }

  const onResize = () => {
    resize();
    draw();
    settle = SETTLE;
    gaps.length = 0;
  };
  const onVisibility = () => {
    if (document.hidden) pause();
    else begin();
  };
  const onMotion = () => {
    pause();
    begin();
  };
  const onLost = (event) => {
    event.preventDefault();
    stop();
    fallback();
  };

  function stop() {
    stopped = true;
    pause();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    motion.removeEventListener?.('change', onMotion);
    canvas.removeEventListener('webglcontextlost', onLost);
  }

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  motion.addEventListener?.('change', onMotion);
  canvas.addEventListener('webglcontextlost', onLost);

  resize();
  draw();
  if (!document.hidden) begin();
  return stop;
}
