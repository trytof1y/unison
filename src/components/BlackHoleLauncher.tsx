import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Pause, Play } from 'lucide-react';
import type { ProviderId, WaveSourceId } from '../types';
import { isWindowVisible } from '../lib/windowVisibility';
import { isTvRuntime } from '../lib/desktopBridge';
import { ProviderIcon } from './ProviderBadge';
import { tr } from '../lib/i18n';

const WAVE_SOURCES: Array<{ id: WaveSourceId; label: string }> = [
  { id: 'yandex', label: 'Моя волна' },
  { id: 'mix', label: 'Микс Unison' },
  { id: 'vk', label: 'VK Микс' },
  { id: 'spotify', label: 'Spotify' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'soundcloud', label: 'SoundCloud' },
];

function waveLabel(src: WaveSourceId): string {
  if (src === 'yandex') return tr('Моя волна', 'My Wave');
  if (src === 'mix') return tr('Микс Unison', 'Unison Mix');
  if (src === 'vk') return tr('VK Микс', 'VK Mix');
  return WAVE_SOURCES.find((s) => s.id === src)?.label || src;
}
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
    float a = 0.56;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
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
  const wakeRef = useRef<(() => void) | null>(null);
  const stateRef = useRef({
    active,
    loading,
    label,
    diameter,
    intensity: 0,
    cyclePhase: 0.08,
    textDirty: true,
  });

  useEffect(() => {
    stateRef.current.active = active;
    stateRef.current.loading = loading;
    stateRef.current.diameter = diameter;
    if (active || loading) wakeRef.current?.();
  }, [active, loading, diameter]);

  useEffect(() => {
    if (stateRef.current.label !== label) {
      stateRef.current.label = label;
      stateRef.current.cyclePhase = 0.05;
      stateRef.current.textDirty = true;
      if (stateRef.current.active || stateRef.current.loading) wakeRef.current?.();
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
      antialias: false,
      alpha: true,
      premultipliedAlpha: false,
      powerPreference: 'default',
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

    const syncSize = () => {
      const sz = Math.max(1, Math.round(stateRef.current.diameter));
      if (canvas.width !== sz || canvas.height !== sz) {
        canvas.width = sz;
        canvas.height = sz;
        gl.viewport(0, 0, sz, sz);
        return true;
      }
      return false;
    };
    syncSize();

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let time = 0;
    let lastTs = performance.now();
    let lastRenderTs = 0;
    let clearedOnce = false;
    let disposed = false;

    const frame = (ts: number) => {
      rafId = 0;
      if (disposed) return;

      const s = stateRef.current;
      const engaged = s.active || s.loading;

      if (!engaged && s.intensity < 0.004) {
        if (!clearedOnce) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          clearedOnce = true;
        }
        s.cyclePhase = 0.05;
        // Stop spinning rAF completely while idle (woken up by wakeRef on hover/load)
        return;
      }

      if (!isWindowVisible()) {
        // Stop spinning while minimized/hidden to tray; wakeRef restarts on hover/load
        return;
      }

      // Cap liquid orb shader to ~25fps (lighter on integrated GPUs)
      if (lastRenderTs > 0 && ts - lastRenderTs < 40) {
        rafId = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      lastRenderTs = ts;

      if (s.textDirty) {
        uploadText(s.label);
        s.textDirty = false;
      }

      const target = engaged ? 1 : 0;
      s.intensity += (target - s.intensity) * Math.min(1, dt * (target > s.intensity ? 4.8 : 2.6));

      if (s.intensity < 0.004) {
        if (!clearedOnce) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          clearedOnce = true;
        }
        s.cyclePhase = 0.05;
        return;
      }
      clearedOnce = false;
      syncSize();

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

    wakeRef.current = () => {
      if (!disposed && !rafId) {
        lastTs = performance.now();
        lastRenderTs = 0;
        rafId = requestAnimationFrame(frame);
      }
    };
    if (stateRef.current.active || stateRef.current.loading) {
      rafId = requestAnimationFrame(frame);
    }
    return () => {
      disposed = true;
      wakeRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      gl.deleteTexture(tex);
      gl.deleteBuffer(quadBuf);
      gl.deleteProgram(prog);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: diameter, height: diameter }}
      className="pointer-events-none absolute inset-0 rounded-full"
    />
  );
}

/**
 * True puddle-reflection water-ripple refraction across the ENTIRE live Unison UI.
 * Generates a real damped concentric wave-normal displacement map (R = dH/dx, G = dH/dy)
 * and drives an SVG <feDisplacementMap> applied directly to #unison-puddle-surface ONLY
 * while the wave travels from the black hole center past all window corners (~2.1s).
 * Zero droplet graphic, zero painted rings — pure optical distortion of the reflection.
 */
function PuddleRippleEffect({
  seq,
  cx,
  cy,
}: {
  seq: number;
  cx: number;
  cy: number;
}) {
  const feImageRef = useRef<SVGFEImageElement | null>(null);
  const feDispRef = useRef<SVGFEDisplacementMapElement | null>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (seq <= 0) return;
    setActive(true);
  }, [seq]);

  useEffect(() => {
    if (!active || seq <= 0) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setActive(false);
      return;
    }

    const target = document.getElementById('unison-puddle-surface');
    const feImage = feImageRef.current;
    const feDisp = feDispRef.current;
    if (!target || !feImage || !feDisp) {
      setActive(false);
      return;
    }

    // Smooth displacement map upscaled bilinearly by Chromium for silky 60fps refraction
    const mapW = 160;
    const mapH = 100;
    const canvas = document.createElement('canvas');
    canvas.width = mapW;
    canvas.height = mapH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setActive(false);
      return;
    }
    const imgData = ctx.createImageData(mapW, mapH);
    const data = imgData.data;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cxN = cx / Math.max(vw, 1);
    const cyN = cy / Math.max(vh, 1);
    const aspect = vw / Math.max(vh, 1);

    // Distance in aspect-corrected normalized units from core center to furthest window corner
    const maxDx = Math.max(cxN, 1 - cxN) * aspect;
    const maxDy = Math.max(cyN, 1 - cyN);
    const maxDist = Math.hypot(maxDx, maxDy) * 1.12;

    // Clean, calm puddle wave packet: 1 primary strong crest + 1 soft follow-wave
    const wavelength = 0.14;
    const durationMs = 2300;
    const maxScalePx = 62; // peak optical refraction in CSS px
    const t0 = performance.now();

    feImage.setAttribute('x', '0');
    feImage.setAttribute('y', '0');
    feImage.setAttribute('width', String(vw));
    feImage.setAttribute('height', String(vh));
    target.style.filter = 'url(#unison-puddle-ripple)';
    target.style.willChange = 'filter';

    let rafId = 0;
    let lastMapTs = 0;

    const renderFrame = (now: number) => {
      const p = (now - t0) / durationMs;
      if (p >= 1) {
        target.style.filter = '';
        target.style.willChange = '';
        setActive(false);
        return;
      }
      if (now - lastMapTs < 20) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      lastMapTs = now;

      // Smooth heavy outward roll so top header & bottom player visibly ripple as it passes
      const eased = 1 - Math.pow(1 - p, 1.55);
      const frontR = eased * maxDist;

      // Keep wave strong enough to bend header, nav icons, and player bar before gently calming past corners
      const curScale = Math.max(
        0,
        maxScalePx * (0.72 + 0.28 * (1 - p)) * Math.min(1, p / 0.05) * (1 - smoothstep(0.84, 1.0, p)),
      );
      feDisp.setAttribute('scale', curScale.toFixed(2));

      // Fill normal map: R = 128 + dH/dx, G = 128 + dH/dy, B = 128, A = 255
      for (let py = 0; py < mapH; py++) {
        const dy = (py + 0.5) / mapH - cyN;
        const rowOff = py * mapW * 4;
        for (let px = 0; px < mapW; px++) {
          const dx = ((px + 0.5) / mapW - cxN) * aspect;
          const dist = Math.hypot(dx, dy);

          // Tight envelope -> only 1 main crisp crest + 1 gentle trailing echo
          const u = (dist - frontR) / wavelength;
          const packetWidth = u > 0 ? 1.15 : 0.42;
          const envelope = Math.exp(-(u * u) * packetWidth);

          const idx = rowOff + px * 4;
          if (envelope < 0.008 || dist < 0.0001) {
            data[idx] = 128;
            data[idx + 1] = 128;
            data[idx + 2] = 128;
            data[idx + 3] = 255;
            continue;
          }

          // Derivative of damped radial sine wave -> exact surface refraction slope
          const slope = -Math.sin(u * Math.PI * 2.0) * envelope;
          const nx = dx / dist;
          const ny = dy / dist;

          data[idx] = Math.min(255, Math.max(0, Math.round(128 + nx * slope * 127)));
          data[idx + 1] = Math.min(255, Math.max(0, Math.round(128 + ny * slope * 127)));
          data[idx + 2] = 128;
          data[idx + 3] = 255;
        }
      }

      ctx.putImageData(imgData, 0, 0);
      const url = canvas.toDataURL('image/png');
      feImage.setAttribute('href', url);

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      target.style.filter = '';
      target.style.willChange = '';
    };
  }, [seq, active, cx, cy]);

  if (!active || typeof document === 'undefined') return null;

  return createPortal(
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 h-0 w-0 overflow-hidden"
    >
      <defs>
        <filter
          id="unison-puddle-ripple"
          x="-4%"
          y="-4%"
          width="108%"
          height="108%"
          filterUnits="objectBoundingBox"
          primitiveUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            ref={feImageRef}
            x="0"
            y="0"
            width="1280"
            height="820"
            preserveAspectRatio="none"
            result="rippleMap"
          />
          <feDisplacementMap
            ref={feDispRef}
            in="SourceGraphic"
            in2="rippleMap"
            scale="0"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>,
    document.body,
  );
}

interface BlackHoleLauncherProps {
  selectedSource: WaveSourceId;
  activeWaveSource: WaveSourceId | null;
  connectedProviders: ProviderId[];
  hasTrack: boolean;
  isPlaying: boolean;
  loading: boolean;
  onSelectSource: (src: WaveSourceId) => void;
  onLaunch: (src: WaveSourceId) => void;
  onPlayPause: () => void;
  onHoverChange?: (hovered: boolean) => void;
}

/**
 * Invisible interactive hit zone perfectly aligned to BlackHoleCanvas's exact
 * locked geometry (holeR = 0.22 * min(W, H), center = (W/2, H/2 - 0.01*min(W, H))).
 * On hover, triggers GPU viscous spiral plasma + double photon ring + seamless
 * per-pixel polar-warped Golos Text label, and pulls the horizontal orbit inward.
 *
 * Click zones when a track is loaded:
 * - Inner central pit / core (r <= 0.285): toggles play/pause on the current track.
 * - Outer swirling plasma (r > 0.285): launches the selected wave recommendation stream.
 */
export function BlackHoleLauncher({
  selectedSource,
  activeWaveSource,
  connectedProviders,
  hasTrack,
  isPlaying,
  loading,
  onSelectSource,
  onLaunch,
  onPlayPause,
  onHoverChange,
}: BlackHoleLauncherProps) {
  const [geom, setGeom] = useState(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 780;
    const m = Math.min(w, h);
    const mobileScale = w < h ? 1.5 : 1.0;
    return { cx: w * 0.5, cy: h * 0.5 - 0.01 * m * mobileScale, r: 0.22 * m * mobileScale };
  });
  const [hovered, setHovered] = useState(false);
  const [tvFocused, setTvFocused] = useState(false);
  const [hoverZone, setHoverZone] = useState<'core' | 'plasma' | null>(null);
  const [rippleSeq, setRippleSeq] = useState(0);
  const [coreBtnVisible, setCoreBtnVisible] = useState(false);
  const hideCoreTimerRef = useRef<number | null>(null);
  const isTv = isTvRuntime();

  const flashCoreButton = () => {
    setCoreBtnVisible(true);
    if (hideCoreTimerRef.current !== null) window.clearTimeout(hideCoreTimerRef.current);
    hideCoreTimerRef.current = window.setTimeout(() => {
      setCoreBtnVisible(false);
      hideCoreTimerRef.current = null;
    }, 3000);
  };

  useEffect(() => {
    return () => {
      if (hideCoreTimerRef.current !== null) window.clearTimeout(hideCoreTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!hasTrack) {
      setCoreBtnVisible(false);
      return;
    }
    flashCoreButton();
  }, [isPlaying, hasTrack]);

  useEffect(() => {
    onHoverChange?.(hovered || loading);
  }, [hovered, loading, onHoverChange]);

  useEffect(() => {
    return () => onHoverChange?.(false);
  }, [onHoverChange]);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = Math.min(w, h);
      const mobileScale = w < h ? 1.5 : 1.0;
      const next = { cx: w * 0.5, cy: h * 0.5 - 0.01 * m * mobileScale, r: 0.22 * m * mobileScale };
      setGeom((prev) =>
        Math.abs(prev.cx - next.cx) < 0.5 &&
        Math.abs(prev.cy - next.cy) < 0.5 &&
        Math.abs(prev.r - next.r) < 0.5
          ? prev
          : next,
      );
    };
    const onResize = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    };
    update();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const currentMeta = WAVE_SOURCES.find((s) => s.id === selectedSource) ?? WAVE_SOURCES[0];
  const isCurrentWavePlaying = activeWaveSource === selectedSource && isPlaying;
  const diameter = Math.round(geom.r) * 2;
  const pitDiameter = Math.round((diameter * 0.27) / 2) * 2;
  const boxLeft = Math.round(geom.cx - diameter / 2);
  const boxTop = Math.round(geom.cy - diameter / 2);
  const orbitR = geom.r * 0.72;
  const isPortraitScreen = typeof window !== 'undefined' && window.innerWidth < window.innerHeight;
  const isMobileCore = typeof window !== 'undefined' && window.innerWidth <= 768;
  const iconBtnSize = Math.max(28, Math.min(isPortraitScreen ? 46 : 36, Math.round(geom.r * 0.25)));

  // On mobile: My Wave lives in its own frosted studio sheet; core is strictly Play / Pause
  // Center icon auto-hides after 3 seconds so the black hole stays uninterrupted.
  if (isMobileCore) {
    return (
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
        <button
          type="button"
          onClick={() => {
            if (hasTrack) flashCoreButton();
            onPlayPause();
          }}
          aria-label={isPlaying ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
          style={{
            left: boxLeft,
            top: boxTop,
            width: diameter,
            height: diameter,
          }}
          className="pointer-events-auto fixed flex cursor-pointer items-center justify-center rounded-full bg-transparent transition active:scale-95 focus:outline-none"
        >
          {hasTrack && (
            <span
              className={`flex h-16 w-16 items-center justify-center rounded-full border border-[#f7f6f3]/20 bg-black/25 text-[#f7f6f3]/80 shadow-[0_0_24px_rgba(247,246,243,0.16)] transition-opacity duration-500 ${
                coreBtnVisible ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {isPlaying ? (
                <Pause strokeWidth={1.6} className="h-7 w-7" />
              ) : (
                <Play strokeWidth={1.6} className="h-7 w-7 translate-x-[2px]" />
              )}
            </span>
          )}
        </button>
      </div>
    );
  }

  const getHitZone = (clientX: number, clientY: number, el: HTMLElement): 'core' | 'plasma' => {
    // TV remote OK / keyboard Enter synthesizes (0, 0) — treat as 'core' toggle when track is playing
    if (clientX === 0 && clientY === 0) return 'core';
    const rect = el.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width * 0.5);
    const dy = clientY - (rect.top + rect.height * 0.5);
    const normR = Math.hypot(dx, dy) / Math.max(1, rect.width * 0.5);
    return normR <= 0.285 ? 'core' : 'plasma';
  };

  const handleCoreClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const zone = getHitZone(e.clientX, e.clientY, e.currentTarget);

    // No track loaded yet: clicking anywhere launches the selected wave
    if (!hasTrack) {
      if (!isTv) setRippleSeq((s) => s + 1);
      onLaunch(selectedSource);
      return;
    }

    // Inner central sphere (core) toggles play/pause for the current track — never ripples
    if (zone === 'core') {
      onPlayPause();
      return;
    }

    // Outer swirling plasma:
    // Ripple ONLY when launching a recommendation for the first time (or switching to another wave source).
    // Pausing or unpausing an already-active wave never triggers the ripple.
    if (activeWaveSource !== selectedSource) {
      if (!isTv) setRippleSeq((s) => s + 1);
      onLaunch(selectedSource);
    } else {
      onPlayPause();
    }
  };

  const orbitOpen = hovered || (isTv && tvFocused);
  const showCorePlayPause = orbitOpen && !loading && hasTrack && (hoverZone === 'core' || isTv);
  const showWaveIcon =
    orbitOpen && !loading && (!hasTrack || hoverZone === 'plasma');

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* Pure optical puddle-ripple refraction across the entire live Unison UI (disabled on TV GPUs) */}
      {!isTv && <PuddleRippleEffect seq={rippleSeq} cx={geom.cx} cy={geom.cy} />}

      {/* Exact circular core hit zone (nothing ever extends past the black rim) */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false);
          setHoverZone(null);
        }}
        onFocusCapture={() => setTvFocused(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setTvFocused(false);
          }
        }}
        style={{
          left: boxLeft,
          top: boxTop,
          width: diameter,
          height: diameter,
        }}
        className={`pointer-events-auto fixed flex items-center justify-center overflow-hidden rounded-full ${
          rippleSeq > 0 ? 'bh-breathe' : ''
        }`}
      >
        <CoreWebGLVortex
          diameter={diameter}
          label={waveLabel(currentMeta.id)}
          active={hovered}
          loading={loading}
        />

        {/* Whisper-faint shimmering inner-sphere icon: Play/Pause on core hover, selected wave icon on plasma hover */}
        <div
          style={{ width: pitDiameter, height: pitDiameter }}
          className={`pointer-events-none absolute z-[5] flex items-center justify-center rounded-full border transition-[border-color,box-shadow] duration-300 ease-out ${
            showCorePlayPause
              ? 'border-[#f7f6f3]/25 shadow-[inset_0_0_16px_rgba(247,246,243,0.10),0_0_14px_rgba(247,246,243,0.16)]'
              : 'border-transparent'
          }`}
        >
          {loading ? (
            <Loader2
              strokeWidth={1.3}
              className="h-6 w-6 animate-spin text-[#f7f6f3]/45 drop-shadow-[0_0_6px_rgba(247,246,243,0.35)]"
            />
          ) : (
            <>
              {/* Play / Pause — locked GPU layer, opacity-only fade so zero sub-pixel snap on settle */}
              <div
                className={`absolute inset-0 flex items-center justify-center [transform:translateZ(0)] will-change-[opacity] transition-opacity duration-300 ease-out ${
                  showCorePlayPause ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {isPlaying ? (
                  <Pause
                    strokeWidth={1.25}
                    className="h-6 w-6 text-[#f7f6f3]/50 drop-shadow-[0_0_7px_rgba(247,246,243,0.38)]"
                  />
                ) : (
                  <Play
                    strokeWidth={1.25}
                    className="h-6 w-6 translate-x-[1px] text-[#f7f6f3]/50 drop-shadow-[0_0_7px_rgba(247,246,243,0.38)]"
                  />
                )}
              </div>

              {/* Selected recommendation platform icon — locked GPU layer, zero sub-pixel snap */}
              <div
                className={`absolute inset-0 flex items-center justify-center text-[#f7f6f3]/55 drop-shadow-[0_0_8px_rgba(247,246,243,0.38)] [transform:translateZ(0)] will-change-[opacity] transition-opacity duration-300 ease-out ${
                  showWaveIcon ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {selectedSource === 'mix' ? (
                  <span className="block h-3.5 w-3.5 rounded-full bg-current" />
                ) : (
                  <ProviderIcon provider={selectedSource} className="h-6 w-6" />
                )}
              </div>
            </>
          )}
        </div>

        {/* Full-core click surface (no native OS tooltip box over the art) */}
        <button
          type="button"
          onClick={handleCoreClick}
          onMouseMove={(e) => {
            const next = getHitZone(e.clientX, e.clientY, e.currentTarget);
            setHoverZone((prev) => (prev === next ? prev : next));
          }}
          aria-label={
            !hasTrack
              ? `${tr('Запустить', 'Launch')}: ${waveLabel(currentMeta.id)}`
              : hoverZone === 'core'
              ? isPlaying
                ? tr('Пауза', 'Pause')
                : tr('Воспроизвести', 'Play')
              : isCurrentWavePlaying
              ? `${tr('Пауза', 'Pause')}: ${waveLabel(currentMeta.id)}`
              : `${tr('Запустить волну', 'Launch wave')}: ${waveLabel(currentMeta.id)}`
          }
          className="absolute inset-0 z-10 cursor-pointer rounded-full bg-transparent focus:outline-none"
        />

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
            ? waveLabel(src.id)
            : `${waveLabel(src.id)} — ${tr('подключите аккаунт', 'connect account')}`;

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
              style={{
                width: iconBtnSize,
                height: iconBtnSize,
                left: '50%',
                top: '50%',
                marginLeft: -iconBtnSize / 2,
                marginTop: -iconBtnSize / 2,
                transform: orbitOpen
                  ? `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px) scale(1)`
                  : 'translate(0px, 0px) scale(0.35)',
                opacity: orbitOpen ? (isConnected ? 1 : 0.65) : 0,
                transitionDelay: orbitOpen ? `${i * 28}ms` : '0ms',
              }}
              className={`absolute z-20 flex items-center justify-center rounded-full transition-all duration-300 ease-out focus:outline-none ${
                isActive
                  ? 'border border-[#f7f6f3] bg-[#f7f6f3] text-[#0a0a0c] shadow-[0_0_16px_rgba(247,246,243,0.45)]'
                  : 'border border-white/45 bg-[#0a0a0c]/[0.92] text-[#f7f6f3] shadow-[0_2px_12px_rgba(0,0,0,0.92)] hover:border-white/90 hover:bg-[#1a1a20]'
              } ${orbitOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              {src.id === 'mix' ? (
                <span className={`h-2.5 w-2.5 rounded-full md:h-2.5 md:w-2.5 ${isActive ? 'bg-[#0a0a0c]' : 'bg-current'}`} />
              ) : (
                <ProviderIcon provider={src.id} className="h-[1.125rem] w-[1.125rem] md:h-4 md:w-4" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
