import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProviderId, WaveSourceId } from '../types';
import { ProviderIcon } from './ProviderBadge';

const WAVE_SOURCES: Array<{ id: WaveSourceId; label: string }> = [
  { id: 'yandex', label: 'Моя волна' },
  { id: 'mix', label: 'Микс Unison' },
  { id: 'vk', label: 'VK Микс' },
  { id: 'spotify', label: 'Spotify' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'soundcloud', label: 'SoundCloud' },
];

// Lower arc strictly INSIDE the black hole event horizon core
const ARC_ANGLES_DEG = [154, 128, 102, 78, 52, 26];

const CORE_VS = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

/**
 * Single-pass GPU event horizon shader:
 * 1) Domain-warped viscous spiral fBM plasma (completely seamless 360° — no polar seam!)
 * 2) Faster bright accretion filaments whipping inward through the heavy dark fluid
 * 3) Rich 3D central black pit with subtle deep horizon caustics & double Doppler photon ring
 * 4) Per-pixel polar UV warping of the crisp Golos Text texture (zero cuts, zero seams!)
 *    — top edge nearly stationary while bottom bends, twists & spirals fluidly into the abyss.
 */
const CORE_FS = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTextTex;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uMelt;      // 0..1 continuous distortion strength
  uniform float uTextFade;  // 0..1 cycle alpha
  uniform float uBoost;     // 1.0 normal, >1.0 loading

  float hash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.53);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  vec2 rot2(vec2 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ang = atan(p.y, p.x);
    float t = uTime * uBoost;

    // 1. Seamless 360° viscous domain-warped spiral plasma (heavy dark liquid / oil look)
    float logR = log(max(r, 0.08));
    // Continuous radial inflow + clockwise spiral twist (no polar cut!)
    vec2 dir = p / max(r, 0.0001);
    float spiralSlow = -logR * 3.4 + t * 0.28;
    vec2 pSlow = rot2(dir, spiralSlow) * (1.35 + (1.0 - r) * 1.9 + sin(logR * 1.2 + t * 0.14) * 0.12);
    vec2 warp1 = vec2(fbm(pSlow + vec2(0.0, t * 0.05)), fbm(pSlow + vec2(4.2, 1.8 - t * 0.04)));
    float visc = fbm(pSlow * 1.25 + warp1 * 2.35 + vec2(t * 0.03));

    // Secondary faster fine filaments racing inward clockwise across the slow heavy fluid
    float spiralFast = -logR * 4.8 + t * 0.72;
    vec2 pFast = rot2(dir, spiralFast) * (2.6 + (1.0 - r) * 3.1);
    float fineNoise = fbm(pFast + warp1 * 1.15);
    float filaments = pow(max(0.0001, clamp(fineNoise * 1.18 - 0.18, 0.0, 1.0)), 3.6);

    // Subtle film grain sparkle matching BlackHoleCanvas's organic texture
    float grain = (hash(floor(vUv * 260.0) + fract(t * 7.0)) - 0.5) * 0.06;

    // 2. Relativistic Doppler palette (restrained, filmic, moody — cool silver left / smoked bronze right)
    float approach = clamp(-p.x / max(r, 0.15), -1.0, 1.0); // +1 left, -1 right
    vec3 coolCol = vec3(0.84, 0.89, 0.96);
    vec3 neutralCol = vec3(0.92, 0.90, 0.86);
    vec3 warmCol = vec3(0.86, 0.62, 0.42);
    vec3 plasmaTint = approach >= 0.0
      ? mix(neutralCol, coolCol, approach * 0.55)
      : mix(neutralCol, warmCol, -approach * 0.62);

    // Spatial masks
    float pitR = 0.255;
    float outerFade = smoothstep(0.99, 0.72, r);
    float outsidePit = smoothstep(pitR - 0.02, pitR + 0.05, r);
    float ib = (r - (pitR + 0.05)) / 0.18;
    float innerBoost = 0.5 + 1.15 * exp(-ib * ib);
    float beam = 0.78 + max(0.0, approach) * 0.42;

    // Thick viscous glow + crisp fast inward veins
    float plasmaIntensity = (pow(max(0.0001, visc), 1.75) * 0.36 + filaments * 0.48) * outerFade * outsidePit * innerBoost * beam;
    vec3 col = plasmaTint * max(0.0, plasmaIntensity + grain * outsidePit * outerFade * 0.45);
    float alpha = clamp(plasmaIntensity * 1.15, 0.0, 0.88);

    // 3. Interesting 3D Central Black Pit: deep abyss + internal warped caustic + double photon halo
    float ir = (r - (pitR + 0.012)) / 0.0085;
    float eh = (r - (pitR + 0.055)) / 0.058;
    float innerRing = exp(-ir * ir);
    float einsteinHalo = exp(-eh * eh);
    float ringShimmer = 0.82 + 0.18 * sin(ang * 3.0 + t * 0.9 + visc * 4.0);
    float ringAlpha = (innerRing * (0.48 + max(0.0, approach) * 0.34) + einsteinHalo * 0.16) * ringShimmer;

    // Dark velvet central shadow mask
    float pitMask = smoothstep(pitR + 0.015, pitR - 0.025, r);
    // Faint mysterious deep caustic inside the rim of the black hole (3D bottomless well feel)
    float deepRim = smoothstep(pitR * 0.45, pitR * 0.98, r) * pitMask;
    float deepCaustic = pow(max(0.0001, visc), 3.0) * deepRim * 0.18;
    vec3 pitCol = mix(vec3(0.0, 0.0, 0.0), plasmaTint * 0.45, deepCaustic);

    col = mix(col, pitCol, pitMask * 0.97);
    alpha = max(alpha, pitMask * 0.94);

    // Add luminous photon ring cleanly right on the event horizon edge
    col += plasmaTint * ringAlpha * 1.15;
    alpha = clamp(max(alpha, ringAlpha * 0.9), 0.0, 0.96);

    // 4. Crisp, seamless, zero-cut per-pixel polar UV warping of ALL-CAPS Golos Text ("МОЯ ВОЛНА")
    // Top edge stays almost pinned; bottom twists, curves & stretches fluidly straight into the black pit!
    float bandOuter = 0.86;
    float bandInner = 0.24;
    if (r < bandOuter && r > bandInner && uTextFade > 0.005) {
      float u = clamp((bandOuter - r) / (bandOuter - bandInner), 0.0, 1.0); // 0=top rim, 1=pit edge

      // Smooth inverse radial stretch: top stays anchored, bottom elongates dramatically downward
      float stretch = 1.0 + uMelt * 2.15;
      float uSrc = u / stretch;
      float rSrc = bandOuter - uSrc * (bandOuter - bandInner);

      // Smooth inverse polar twist matched to clockwise vortex rotation: add so drawn letters curve WITH the plasma!
      float uSafe = max(0.0001, u);
      float topDrift = uMelt * 0.065;
      float curveTwist = uMelt * pow(uSafe, 2.05) * 1.38;
      float angSrc = ang + topDrift + curveTwist;

      vec2 pSrc = vec2(cos(angSrc), sin(angSrc)) * rSrc;
      vec2 uvSrc = pSrc * 0.5 + 0.5;

      // Subtle optical RGB refraction dispersion strictly on the stretched bottom half
      float disp = uMelt * pow(uSafe, 1.8) * 0.0065;
      vec2 tang = vec2(-sin(angSrc), cos(angSrc)) * disp;
      float tR = texture2D(uTextTex, uvSrc + tang).a;
      float tG = texture2D(uTextTex, uvSrc).a;
      float tB = texture2D(uTextTex, uvSrc - tang).a;

      // Gentle vertical fade so stretched tips dissolve smoothly into the dark gravity pit
      float tipFade = 1.0 - smoothstep(0.56, 0.98, u) * (0.28 + uMelt * 0.72);
      // Mask out text pixels accidentally wrapped near the bottom icon arc
      float topDomeMask = smoothstep(-0.32, 0.28, pSrc.y);
      float maskA = uTextFade * tipFade * topDomeMask * smoothstep(pitR - 0.02, pitR + 0.07, r);

      vec3 tColor = vec3(tR * 0.96, tG * 0.94, tB * 0.91);
      float tAlpha = max(max(tR, tG), tB) * maskA * 0.9;
      if (tAlpha > 0.005) {
        // Subtle dark ink halo under text for effortless contrast over swirling plasma
        col = mix(col, tColor, clamp(tAlpha, 0.0, 1.0));
        alpha = clamp(max(alpha, tAlpha), 0.0, 0.98);
      }
    }

    // 5. Subtle dark readability cushion behind the lower platform icon arc
    float arcDist = length(vec2(p.x * 0.85, p.y + 0.68));
    float cushion = smoothstep(0.68, 0.14, arcDist) * 0.38;
    col = mix(col, vec3(0.015, 0.015, 0.02), cushion);
    alpha = clamp(max(alpha, cushion * 0.95), 0.0, 0.98);

    // Subtle overall fade-in/out on hover
    alpha *= uIntensity;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Renders the crisp ALL-CAPS Golos Text curved cleanly along the top dome onto a high-res
 * square canvas texture (transparent background) so the WebGL shader can warp every single
 * pixel seamlessly with zero cuts, zero seams, and zero jagged strip artifacts.
 */
function renderCurvedTextTexture(text: string, size = 1024): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const upper = text.toUpperCase();
  const cx = size * 0.5;
  const cy = size * 0.5;
  const maxR = size * 0.5;
  const fontPx = Math.round(size * 0.078);
  const tracking = fontPx * 0.11;
  const fontSpec = `600 ${fontPx}px "Golos Text", "Segoe UI", system-ui, sans-serif`;

  ctx.clearRect(0, 0, size, size);
  ctx.font = fontSpec;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';

  const chars = Array.from(upper);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalLen =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;

  // Match shader's bandOuter = 0.86 (top of letters starts cleanly near r = 0.84)
  const topR = maxR * 0.84;
  let cursor = -totalLen * 0.5;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const w = widths[i];
    const offsetS = cursor + w * 0.5;
    cursor += w + tracking;
    if (!ch.trim()) continue;

    const ang = -Math.PI * 0.5 + offsetS / topR;
    const x = cx + Math.cos(ang) * topR;
    const y = cy + Math.sin(ang) * topR;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang + Math.PI * 0.5);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }

  return canvas;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function CoreWebGLVortex({
  diameter,
  label,
  active,
  loading,
}: {
  diameter: number;
  label: string;
  active: boolean;
  loading: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    active,
    loading,
    label,
    intensity: 0,
    cyclePhase: 0.08,
    textDirty: true,
  });

  useEffect(() => {
    stateRef.current.active = active;
    stateRef.current.loading = loading;
  }, [active, loading]);

  useEffect(() => {
    if (stateRef.current.label !== label) {
      stateRef.current.label = label;
      stateRef.current.cyclePhase = 0.05;
      stateRef.current.textDirty = true;
    }
  }, [label]);

  useEffect(() => {
    const bump = () => {
      stateRef.current.textDirty = true;
    };
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.load('600 80px "Golos Text"').then(bump).catch(() => undefined);
      void document.fonts.ready.then(bump).catch(() => undefined);
      document.fonts.addEventListener?.('loadingdone', bump);
      return () => document.fonts.removeEventListener?.('loadingdone', bump);
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', {
      antialias: true,
      alpha: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, CORE_VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, CORE_FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uTextTex = gl.getUniformLocation(prog, 'uTextTex');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uIntensity = gl.getUniformLocation(prog, 'uIntensity');
    const uMelt = gl.getUniformLocation(prog, 'uMelt');
    const uTextFade = gl.getUniformLocation(prog, 'uTextFade');
    const uBoost = gl.getUniformLocation(prog, 'uBoost');

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const uploadText = (txt: string) => {
      const texCanvas = renderCurvedTextTexture(txt, 1024);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texCanvas);
    };

    uploadText(stateRef.current.label);
    stateRef.current.textDirty = false;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(diameter * dpr));
    canvas.height = Math.max(1, Math.round(diameter * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let time = 0;
    let lastTs = performance.now();

    const frame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const s = stateRef.current;
      if (s.textDirty) {
        uploadText(s.label);
        s.textDirty = false;
      }

      const engaged = s.active || s.loading;
      const target = engaged ? 1 : 0;
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 4.8 : 2.6));

      if (s.intensity < 0.004) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        s.cyclePhase = 0.05;
        rafId = requestAnimationFrame(frame);
        return;
      }

      if (!reduceMotion) {
        time += dt;
        // Slow, hypnotic 22-second liquid twist/melt cycle (faster while picking tracks)
        const dur = s.loading ? 11.0 : 22.0;
        s.cyclePhase = (s.cyclePhase + dt / dur) % 1;
      }

      const p = reduceMotion ? 0.08 : s.cyclePhase;
      const textFade = smoothstep(0.0, 0.1, p) * (1 - smoothstep(0.76, 0.96, p));
      const melt = Math.pow(smoothstep(0.05, 0.92, p), 1.35);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uTextTex, 0);
      gl.uniform1f(uTime, time);
      gl.uniform1f(uIntensity, s.intensity);
      gl.uniform1f(uMelt, melt);
      gl.uniform1f(uTextFade, textFade);
      gl.uniform1f(uBoost, s.loading ? 1.55 : 1.0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      gl.deleteTexture(tex);
      gl.deleteBuffer(quadBuf);
      gl.deleteProgram(prog);
    };
  }, [diameter]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: diameter, height: diameter }}
      className="pointer-events-none absolute inset-0 rounded-full"
    />
  );
}

const SHOCK_VS = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

/**
 * Full-viewport cinematic gravitational shockwave expanding from the exact black hole
 * center all the way past the furthest corners of the app window.
 */
const SHOCK_FS = `
  precision highp float;
  varying vec2 vUv;
  uniform vec2 uRes;
  uniform vec2 uCenter;   // in pixels, WebGL bottom-left origin
  uniform float uRadius;  // current primary wavefront radius in pixels
  uniform float uMaxR;    // distance to furthest corner in pixels
  uniform float uProg;    // 0..1 normalized lifetime

  float hash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.53);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = rot * p * 2.05 + vec2(3.1, 7.4);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 px = vUv * uRes;
    vec2 delta = px - uCenter;
    float d = length(delta);
    float nr = d / max(uMaxR, 1.0);
    vec2 dir = delta / max(d, 0.0001);

    // Subtle organic turbulence along the shock front (seamless 360° via unit dir)
    float turb = fbm(dir * 5.2 + vec2(uProg * 2.4, nr * 3.0)) - 0.5;
    float grain = (hash(floor(px * 0.5) + fract(uProg * 13.0)) - 0.5);

    // Wavefront thickness widens slightly as it travels across the window
    float wBase = (18.0 + uProg * 44.0) * (uRes.y / 780.0);
    float dWarp = d + turb * wBase * 0.85;

    // Overall cinematic fade: sharp & punchy at launch, dissolves softly past screen corners
    float lifeFade = (1.0 - smoothstep(0.55, 1.0, uProg)) * smoothstep(0.0, 0.04, uProg);

    // 1. Primary pressure crest (razor dark ink front + thin bright outer flash edge)
    float frontPos = dWarp - uRadius;
    float fMain = frontPos / max(wBase * 0.34, 1.0);
    float darkCrest = exp(-fMain * fMain);

    float fBright = (frontPos - wBase * 0.24) / max(wBase * 0.19, 1.0);
    float brightEdge = exp(-fBright * fBright);

    // 2. Heavy turbulent vacuum wake trailing behind the primary front
    float wakeMask = smoothstep(wBase * 0.1, -wBase * 0.35, frontPos)
                   * smoothstep(-wBase * 4.2, -wBase * 0.25, frontPos);
    float wakeNoise = fbm(dir * 8.5 + vec2(nr * 6.5 - uProg * 4.5, uProg * 1.4));
    float wake = wakeMask * (0.28 + 0.72 * wakeNoise) * (1.0 - uProg * 0.35);

    // 3. Secondary trailing harmonic echo shock ring
    float r2 = uRadius * 0.72;
    float fEcho = (dWarp - r2) / max(wBase * 0.42, 1.0);
    float echoRing = exp(-fEcho * fEcho) * smoothstep(0.08, 0.22, uProg) * 0.42;

    // 4. Subtle inner radial burst haze right at click impact
    float flash = exp(-nr * 5.2) * (1.0 - smoothstep(0.0, 0.34, uProg)) * 0.38;

    // 5. Micro-chromatic optical dispersion strictly on the leading pressure rim
    float fCool = (frontPos - wBase * 0.32) / max(wBase * 0.22, 1.0);
    float fWarm = (frontPos + wBase * 0.18) / max(wBase * 0.24, 1.0);
    float dispCool = exp(-fCool * fCool) * 0.16;
    float dispWarm = exp(-fWarm * fWarm) * 0.14;

    // Composite monochrome ink + subtle bright edge + whisper-light optical tint
    float inkAlpha = clamp(darkCrest * 0.56 + wake * 0.24 + echoRing * 0.44 + grain * wakeMask * 0.05, 0.0, 0.72);
    float lightAlpha = clamp(brightEdge * 0.62 + flash, 0.0, 0.78);

    vec3 inkCol = vec3(0.035, 0.035, 0.045);
    vec3 lightCol = vec3(0.985, 0.98, 0.965);
    vec3 tintCol = vec3(0.82, 0.88, 0.96) * dispCool + vec3(0.92, 0.76, 0.62) * dispWarm;

    float totalAlpha = clamp((inkAlpha + lightAlpha * 0.85 + dispCool + dispWarm) * lifeFade, 0.0, 0.82);
    if (totalAlpha <= 0.003) discard;

    vec3 col = mix(inkCol, lightCol, clamp(lightAlpha / max(inkAlpha + lightAlpha, 0.001), 0.0, 1.0));
    col = mix(col, tintCol, 0.26 * clamp(dispCool + dispWarm, 0.0, 1.0));

    gl_FragColor = vec4(col, totalAlpha);
  }
`;

function ShockwaveOverlay({
  seq,
  cx,
  cy,
  coreR,
}: {
  seq: number;
  cx: number;
  cy: number;
  coreR: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (seq <= 0) return;
    setVisible(true);
  }, [seq]);

  useEffect(() => {
    if (!visible || seq <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', {
      antialias: true,
      alpha: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      setVisible(false);
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, SHOCK_VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SHOCK_FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uCenter = gl.getUniformLocation(prog, 'uCenter');
    const uRadius = gl.getUniformLocation(prog, 'uRadius');
    const uMaxR = gl.getUniformLocation(prog, 'uMaxR');
    const uProg = gl.getUniformLocation(prog, 'uProg');

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setVisible(false);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);

    // Distance from black hole center to the furthest window corner (+overshoot so wave exits cleanly)
    const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * 1.16 * dpr;
    const centerX = cx * dpr;
    const centerY = (h - cy) * dpr; // WebGL origin is bottom-left
    const startR = coreR * 0.24 * dpr;
    const durationMs = 1350;
    const t0 = performance.now();

    let rafId = 0;
    const tick = (now: number) => {
      const raw = (now - t0) / durationMs;
      if (raw >= 1) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        setVisible(false);
        return;
      }

      // Explosive initial burst out of the core -> heavy atmospheric deceleration to screen edges
      const easeOut = 1 - Math.pow(1 - raw, 2.55);
      const radius = startR + (maxR - startR) * easeOut;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(prog);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform2f(uCenter, centerX, centerY);
      gl.uniform1f(uRadius, radius);
      gl.uniform1f(uMaxR, maxR);
      gl.uniform1f(uProg, raw);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      gl.deleteBuffer(quadBuf);
      gl.deleteProgram(prog);
    };
  }, [seq, visible, cx, cy, coreR]);

  if (!visible || typeof document === 'undefined') return null;
  return createPortal(
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-[35] h-screen w-screen"
    />,
    document.body,
  );
}

interface BlackHoleLauncherProps {
  selectedSource: WaveSourceId;
  activeWaveSource: WaveSourceId | null;
  connectedProviders: ProviderId[];
  isPlaying: boolean;
  loading: boolean;
  onSelectSource: (src: WaveSourceId) => void;
  onLaunch: (src: WaveSourceId) => void;
  onHoverChange?: (hovered: boolean) => void;
}

/**
 * Invisible interactive hit zone perfectly aligned to BlackHoleCanvas's exact
 * locked geometry (holeR = 0.22 * min(W, H), center = (W/2, H/2 - 0.01*min(W, H))).
 * On hover, triggers GPU viscous spiral plasma + double photon ring + seamless
 * per-pixel polar-warped Golos Text label, and pulls the horizontal orbit inward.
 */
export function BlackHoleLauncher({
  selectedSource,
  activeWaveSource,
  connectedProviders,
  isPlaying,
  loading,
  onSelectSource,
  onLaunch,
  onHoverChange,
}: BlackHoleLauncherProps) {
  const [geom, setGeom] = useState(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 780;
    const m = Math.min(w, h);
    return { cx: w * 0.5, cy: h * 0.5 - 0.01 * m, r: 0.22 * m };
  });
  const [hovered, setHovered] = useState(false);
  const [rippleSeq, setRippleSeq] = useState(0);

  useEffect(() => {
    onHoverChange?.(hovered || loading);
  }, [hovered, loading, onHoverChange]);

  useEffect(() => {
    return () => onHoverChange?.(false);
  }, [onHoverChange]);

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = Math.min(w, h);
      setGeom({ cx: w * 0.5, cy: h * 0.5 - 0.01 * m, r: 0.22 * m });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const currentMeta = WAVE_SOURCES.find((s) => s.id === selectedSource) ?? WAVE_SOURCES[0];
  const isCurrentWavePlaying = activeWaveSource === selectedSource && isPlaying;
  const diameter = Math.round(geom.r * 2);
  const orbitR = geom.r * 0.72;
  const iconBtnSize = Math.max(28, Math.min(36, Math.round(geom.r * 0.21)));
  const statusWhisper = loading ? 'подбираем…' : isCurrentWavePlaying ? 'пауза' : '';

  const handleCoreClick = () => {
    setRippleSeq((s) => s + 1);
    onLaunch(selectedSource);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* Full-viewport cinematic WebGL gravitational shockwave expanding from core to all window edges */}
      <ShockwaveOverlay seq={rippleSeq} cx={geom.cx} cy={geom.cy} coreR={geom.r} />

      {/* Exact circular core hit zone (nothing ever extends past the black rim) */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          left: geom.cx - geom.r,
          top: geom.cy - geom.r,
          width: diameter,
          height: diameter,
        }}
        className={`pointer-events-auto fixed flex items-center justify-center overflow-hidden rounded-full ${
          rippleSeq > 0 ? 'bh-breathe' : ''
        }`}
      >
        <CoreWebGLVortex
          diameter={diameter}
          label={currentMeta.label}
          active={hovered}
          loading={loading}
        />

        {/* Full-core click surface (no native OS tooltip box over the art) */}
        <button
          type="button"
          onClick={handleCoreClick}
          aria-label={isCurrentWavePlaying ? `Пауза: ${currentMeta.label}` : `Запустить: ${currentMeta.label}`}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center rounded-full bg-transparent text-[#f7f6f3] focus:outline-none"
        >
          {statusWhisper ? (
            <span
              className={`mt-14 rounded-full bg-black/75 px-2.5 py-0.5 text-[10px] font-medium tracking-[0.04em] text-[#f7f6f3]/85 backdrop-blur-sm transition-opacity duration-300 ${
                hovered || loading ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {statusWhisper}
            </span>
          ) : null}
        </button>

        {/* High-contrast orbital arc of platform icons STRICTLY INSIDE the lower dome */}
        {WAVE_SOURCES.map((src, i) => {
          const rad = (ARC_ANGLES_DEG[i] * Math.PI) / 180;
          const ox = Math.cos(rad) * orbitR;
          const oy = Math.sin(rad) * orbitR;
          const isActive = selectedSource === src.id;
          const isAuthNeeded = src.id === 'spotify' || src.id === 'vk';
          const isConnected =
            !isAuthNeeded || connectedProviders.includes(src.id as ProviderId);
          const tooltip = isConnected
            ? src.label
            : `${src.label} — подключите аккаунт`;

          return (
            <button
              key={src.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectSource(src.id);
              }}
              aria-pressed={isActive}
              aria-label={tooltip}
              title={tooltip}
              style={{
                width: iconBtnSize,
                height: iconBtnSize,
                left: '50%',
                top: '50%',
                marginLeft: -iconBtnSize / 2,
                marginTop: -iconBtnSize / 2,
                transform: hovered
                  ? `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px) scale(1)`
                  : 'translate(0px, 0px) scale(0.35)',
                opacity: hovered ? (isConnected ? 1 : 0.65) : 0,
                transitionDelay: hovered ? `${i * 28}ms` : '0ms',
              }}
              className={`absolute z-20 flex items-center justify-center rounded-full transition-all duration-300 ease-out focus:outline-none ${
                isActive
                  ? 'border border-[#f7f6f3] bg-[#f7f6f3] text-[#0a0a0c] shadow-[0_0_16px_rgba(247,246,243,0.45)]'
                  : 'border border-white/45 bg-[#0a0a0c]/[0.92] text-[#f7f6f3] shadow-[0_2px_12px_rgba(0,0,0,0.92)] hover:border-white/90 hover:bg-[#1a1a20]'
              } ${hovered ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              {src.id === 'mix' ? (
                <span className={`h-2.5 w-2.5 rounded-full ${isActive ? 'bg-[#0a0a0c]' : 'bg-current'}`} />
              ) : (
                <ProviderIcon provider={src.id} className="h-4 w-4" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
