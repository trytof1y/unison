import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AudioEngine } from '../lib/audioEngine';

/**
 * Exact user-approved monochrome WebGL black hole background.
 * Locked values:
 *  - vCount: 34000, vSize: 1.10, vAlpha: 0.55, coreShare: 0.45, coreWidth: 1.05, tailSpread: 1.90
 *  - hCount: 32000, hSize: 1.10, hAlpha: 0.55, hThick: 1.25, hSpread: 0.75, hOffsetY: -0.165
 *  - holeR: 0.220 (R_REF: 0.180), edgeSoft: 0.100, haloAmt: 0.105, ringGlow: 1.05, ringThick: 1.45, flareAmt: 1.00
 *  - pointScale: 1.6, sizeSpread: 1.10, infallAmt: 1.00, speedMul: 0.03125, INITIAL_TIME: 66.7
 */
const BH = {
  REF_STAGE_H: 580,
  INITIAL_TIME: 66.7,
  RING_COUNT: 4650,
  DUST_COUNT: 180,
  EXTRA_H: 12000,
  EXTRA_V: 16000,
  EXTRA_RING: 2400,
  EXTRA_DUST: 300,
  pointScale: 1.6,
  sizeSpread: 1.1,
  infallAmt: 1.0,
  speedMul: 0.03125,
  R_REF: 0.18,
  holeR: 0.22,
  edgeSoft: 0.1,
  haloAmt: 0.105,
  ringGlow: 1.05,
  ringThick: 1.45,
  flareAmt: 1.0,
  vCount: 34000,
  vSize: 1.1,
  vAlpha: 0.55,
  coreShare: 0.45,
  coreWidth: 1.05,
  tailSpread: 1.9,
  hCount: 32000,
  hSize: 1.1,
  hAlpha: 0.55,
  hThick: 1.25,
  hSpread: 0.75,
  hOffsetY: -0.165,
} as const;

const SPHERE_VS = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const SPHERE_FS = `
  precision highp float;
  varying vec2 vUv;
  uniform vec2 uRes;
  uniform float uR;
  uniform float uEdgeSoft;
  uniform float uHaloAmt;
  uniform float uRingGlow;
  uniform float uRingThick;
  uniform float uFlareAmt;
  uniform float uAudioKick;
  uniform float uAudioSub;
  uniform float uAudioMid;
  uniform float uVibTime;
  uniform float uCamFocus;
  uniform float uDark;
  void main() {
    float aspect = uRes.x / max(1.0, uRes.y);
    float zoom = mix(1.0, (0.333 * aspect) / uR, uCamFocus);
    float panX = mix(0.0, 0.50 * aspect, uCamFocus);

    vec2 p = (vUv * uRes - uRes * 0.5) / min(uRes.x, uRes.y);
    p = (p - vec2(panX, 0.0)) / zoom;
    p.y -= 0.01;
    float d = length(p);
    float R = uR;

    // In Focus Mode, turn the towering visible white left-rim arc into a live audio-reactive wave
    float rimWave = 0.0;
    if (uCamFocus > 0.001) {
      float theta = atan(p.y, -p.x);
      float edgeMask = smoothstep(-0.25, 0.85, -p.x / max(0.0001, d));
      float w1 = sin(theta * 6.0 + uVibTime * 3.1) * (uAudioKick * 0.0038 + 0.0005);
      float w2 = sin(theta * 13.0 - uVibTime * 5.4) * uAudioSub * 0.0023;
      float w3 = sin(theta * 21.0 + uVibTime * 7.8) * uAudioMid * 0.0014;
      float w4 = cos(theta * 31.0 - uVibTime * 9.2) * (uAudioKick * 0.0011 + uAudioSub * 0.0007);
      rimWave = (w1 + w2 + w3 + w4) * uCamFocus * edgeMask;
    }
    float dW = d + rimWave;

    vec3 bg = mix(vec3(0.968, 0.965, 0.955), vec3(0.039, 0.039, 0.047), uDark);

    float softHalo = exp(-pow(max(0.0, dW - R * 1.04) / (R * (0.92 + uAudioKick * 0.24)), 2.0)) * (uHaloAmt + uAudioKick * 0.058);
    vec3 col = mix(bg - vec3(softHalo), bg + vec3(softHalo * 1.35), uDark);

    float coreMask = smoothstep(R * (1.0 + uEdgeSoft * 0.35), R * (1.0 - uEdgeSoft * 0.78), dW);
    col = mix(col, vec3(0.008, 0.008, 0.01), coreMask);

    float ringThick = uRingThick / mix(1.0, 1.15, uCamFocus);
    float sideFlare = pow(abs(p.x / max(0.0001, d)), 9.0);
    float outerRing = exp(-pow((dW - R * 1.022) / ((0.0022 + sideFlare * 0.0025 + abs(rimWave) * 0.35) * ringThick), 2.0));
    float innerRing = exp(-pow((dW - R * 0.985) / (0.0016 * ringThick), 2.0)) * 0.65;
    float flareGlow = exp(-pow((dW - R * 1.01) / (0.018 * ringThick), 2.0)) * sideFlare * 0.45 * uFlareAmt;

    float ringGlow = uRingGlow + uAudioKick * 0.38 + uCamFocus * 0.14;
    float ringLight = clamp((outerRing * (0.78 + sideFlare * 0.35 * uFlareAmt) + innerRing) * ringGlow + flareGlow, 0.0, 1.0);
    col = mix(col, vec3(0.99, 0.99, 0.98), ringLight);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const PART_VS = `
  precision highp float;
  attribute vec4 aData;
  attribute vec4 aStyle;
  uniform vec2 uRes;
  uniform float uR;
  uniform float uTime;
  uniform float uInfall;
  uniform float uPointScale;
  uniform float uSizeSpread;
  uniform float uCoreWidth;
  uniform float uTailSpread;
  uniform float uVSize;
  uniform float uVAlpha;
  uniform float uHSize;
  uniform float uHAlpha;
  uniform float uHThick;
  uniform float uHSpread;
  uniform float uHOffsetY;
  uniform float uSizeScale;
  uniform float uDpr;
  uniform float uPass;
  uniform float uHoverPull;
  uniform float uAudioKick;
  uniform float uAudioSub;
  uniform float uAudioMid;
  uniform float uVibTime;
  uniform float uCamFocus;
  uniform float uDark;
  varying vec4 vColor;

  void main() {
    float baseAng = aData.x;
    float rawRNorm = aData.y;
    float isFocusExtra = step(5.0, aData.z);
    float kind = aData.z - isFocusExtra * 10.0;
    float spd = aData.w;

    float sz = max(0.35, 0.95 + (aStyle.x - 0.95) * uSizeSpread);
    float al = aStyle.y;
    float jit = aStyle.z;
    float sSeed = aStyle.w;

    float aspect = uRes.x / uRes.y;
    float R = uR;

    float rNorm = rawRNorm;
    if (kind < 2.5 && uInfall > 0.001) {
      float drift = uTime * (0.045 + sSeed * 0.03) * uInfall;
      rNorm = fract(rawRNorm - drift);
    }

    float keplerBoost = 1.0 + (1.0 - rNorm) * 1.15;
    float ang = baseAng + uTime * spd * keplerBoost;

    float wob1 = sin(ang * 3.0 + sSeed * 25.0) * 0.018;
    float wob2 = cos(ang * 7.0 - uTime * 1.4 + sSeed * 40.0) * 0.012;
    float turb = wob1 + wob2;

    vec2 pos = vec2(0.0);
    float layerPass = 0.0;
    vec3 col = vec3(0.06);
    float finalAlpha = 0.0;
    float radialSize = kind < 2.5
      ? mix(1.72, 0.34, pow(clamp(rNorm, 0.0, 1.0), 0.66))
      : (kind < 3.5 ? 1.18 : 0.45);
    float pSize = sz * uPointScale * radialSize;

    // Early out for focus-mode extra density particles when resting (bit-for-bit locked home screen)
    if (isFocusExtra > 0.5 && uCamFocus < 0.001) {
      gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
      gl_PointSize = 0.0;
      vColor = vec4(0.0);
      return;
    }

    if (kind < 0.5) {
      float s = sin(ang);
      float c = cos(ang);
      layerPass = s > 0.02 ? 1.0 : 0.0;

      float rRef = 0.180;
      float innerDisk = R * 1.01;
      float outerDisk = rRef * (1.01 + 2.52 * uHSpread);
      float room = max(0.012, outerDisk - innerDisk);
      float refRoom = max(0.012, rRef * 2.52);
      float roomRatio = clamp(room / refRoom, 0.08, 2.0);

      float tDisk = pow(rNorm, 1.12);
      float rad = mix(innerDisk, outerDisk, tDisk) + turb * (0.4 + rNorm * 1.7) * rRef * roomRatio;
      rad = min(rad, outerDisk * 1.04);
      // Kick drives pulsation (expansion & thickness swell); sustained sub-bass drives tremor & wave (0 at rest)
      rad *= 1.0 + uAudioKick * (0.022 + rNorm * 0.052);
      float rx = rad * 1.24;
      float absThick = max(0.05, abs(uHThick));
      float thickness = rRef * (0.29 + rNorm * 0.165) * uHThick * (0.85 + 0.15 * (R / rRef));
      float hWave = (uAudioSub > 0.0001)
        ? sin(c * 10.0 + uVibTime * 16.0 + sSeed * 25.0) * rRef * 0.027 * uAudioSub * (0.35 + rNorm * 0.65)
        : 0.0;
      float ly = (s * thickness + (jit - 0.5) * rRef * (0.07 + rNorm * 0.18) * absThick * roomRatio) * (1.0 + uAudioKick * 0.20)
        + sin(c * 4.0 + uTime * 0.6 + sSeed * 12.0) * rRef * 0.02 * roomRatio
        + hWave;
      float wingLift = exp(-pow(abs(c) - 0.78, 2.0) * 5.0) * (1.0 - rNorm * 0.55) * rRef * 0.095;
      pos = vec2(c * rx, ly + wingLift * (s < 0.0 ? 1.0 : -0.20) + R * uHOffsetY);

      if (uAudioSub > 0.0001) {
        vec2 hTremor = vec2(
          sin(uVibTime * 22.0 + sSeed * 91.0),
          cos(uVibTime * 26.0 + jit * 83.0)
        ) * R * uAudioSub * 0.0096 * (0.4 + 0.6 * rNorm);
        pos += hTremor;
      }

      float tilt = -0.055;
      pos = vec2(pos.x * cos(tilt) - pos.y * sin(tilt), pos.x * sin(tilt) + pos.y * cos(tilt));

      // On hover, softly disperse the front horizontal band into airy translucent dust mist
      // across the black sphere, then smoothly re-condense back into the tight band on both sides.
      float rawCoreDist = length(pos);
      bool rawOverCore = rawCoreDist < R * 0.99;
      float pullEase = uHoverPull * uHoverPull * (3.0 - 2.0 * uHoverPull);
      float mistFade = 1.0;
      float mistSizeBoost = 1.0;

      if (uHoverPull > 0.001 && rawOverCore && layerPass > 0.5) {
        float xFrac = clamp(abs(pos.x) / max(R * 0.99, 0.001), 0.0, 1.0);
        float midMask = 1.0 - smoothstep(0.45, 0.98, xFrac);
        float spreadBoost = pullEase * midMask;

        // Soft billowing vertical dispersion + faint organic curl strictly inside the sphere
        float driftA = (jit - 0.5) * R * 1.48 * spreadBoost;
        float driftB = (fract(sSeed * 11.3) - 0.5) * R * 0.78 * spreadBoost;
        float curlY = sin(ang * 3.0 + sSeed * 10.0 + uTime * 0.4) * R * 0.08 * spreadBoost;
        float targetY = pos.y + driftA + driftB + curlY;
        float maxY = sqrt(max(0.0, (R * 0.96) * (R * 0.96) - pos.x * pos.x));
        pos.y = clamp(targetY, -maxY, maxY);

        mistFade = 1.0 - spreadBoost * 0.85;
        mistSizeBoost = 1.0 + spreadBoost * 0.6;
      }

      float clump = 0.44 + 0.56 * pow(0.5 + 0.5 * sin(ang * 4.0 + rNorm * 18.0 + sSeed * 8.0), 1.35);
      float edgeFade = (1.0 - smoothstep(0.68, 1.0, rNorm)) * smoothstep(0.0, 0.06, rNorm);
      float dCore = length(pos);
      bool overCore = rawOverCore || dCore < R * 0.99;

      pSize *= uHSize * mistSizeBoost;
      if (layerPass < 0.5 && overCore) {
        finalAlpha = 0.0;
      } else if (rawOverCore) {
        float innerGlow = exp(-pow(rNorm / 0.30, 1.7));
        float l = 0.74 + 0.26 * (0.5 + 0.5 * sSeed) * innerGlow;
        col = vec3(min(1.0, l));
        finalAlpha = min(1.0, al * edgeFade * clump * (0.62 + innerGlow * 0.45) * uHAlpha) * mistFade;
      } else {
        float bandShade = mix(0.88, 0.015, smoothstep(0.05, 0.36, rNorm));
        float filament = smoothstep(0.20, 0.80, 0.5 + 0.5 * sin(rNorm * 44.0 + sSeed * 6.0));
        float lum = mix(bandShade, 0.02, filament * 0.72);
        col = vec3(lum);
        pSize *= 1.0 + uAudioKick * 0.15;
        finalAlpha = min(1.0, al * edgeFade * clump * (0.90 + (1.0 - lum) * 0.45) * uHAlpha * (1.0 + uAudioKick * 0.28));
      }
    } else if (kind < 2.5) {
      layerPass = 0.0;
      float sign = kind < 1.5 ? 1.0 : -1.0;
      float u = fract(ang / 3.14159265);
      float theta = u * 3.14159265;
      float ca = cos(theta);
      float sa = sin(theta);

      float rRef = 0.180;
      float innerPart = min(rNorm, 0.42);
      float outerTail = max(0.0, rNorm - 0.42);
      float radialOffset = innerPart * 0.66 * uCoreWidth + outerTail * 0.72 * uTailSpread;
      float maxOffset = 0.42 * 0.66 * uCoreWidth + 0.58 * 0.72 * uTailSpread;
      float tNorm = clamp(radialOffset / max(0.001, maxOffset), 0.0, 1.0);

      float innerArch = R * 1.03;
      float outerArch = rRef * (1.03 + maxOffset);
      float room = max(0.008, outerArch - innerArch);
      float refRoom = outerArch - rRef * 1.03;
      float roomRatio = clamp(room / refRoom, 0.08, 1.6);

      float tailFactor = smoothstep(0.28, 0.95, rNorm);
      float archR = mix(innerArch, outerArch, tNorm) + turb * rRef * (0.045 + tailFactor * 0.14 * uTailSpread) * roomRatio;
      archR = min(archR, outerArch * 1.015);
      // Kick drives radial halo pulsation (0 at rest)
      if (uAudioKick > 0.0001) {
        float haloBreath = uAudioKick * (0.010 + rNorm * 0.115);
        archR *= 1.0 + haloBreath;
      }

      float maxShoulder = rRef * (0.11 + maxOffset * 0.58);
      float shoulder = pow(abs(ca), 3.6) * mix(rRef * 0.11 * roomRatio, maxShoulder, tNorm);
      float x = ca * (archR * 1.03 + shoulder) + (sSeed - 0.5) * rRef * (0.012 + tailFactor * 0.055 * uTailSpread) * roomRatio;
      float y = sign * sa * archR * 0.98 - R * 0.02 + (jit - 0.5) * rRef * (0.012 + tailFactor * 0.058 * uTailSpread) * roomRatio;
      pos = vec2(x, y);

      // Sustained sub-bass / 808 drives particle tremor (0 at rest)
      if (uAudioSub > 0.0001) {
        vec2 vTremor = vec2(
          sin(uVibTime * 24.0 + baseAng * 13.0 + sSeed * 77.0),
          cos(uVibTime * 29.0 + jit * 97.0 + rNorm * 19.0)
        ) * R * uAudioSub * 0.0096 * (0.35 + 0.65 * rNorm);
        pos += vTremor;
      }

      if (length(pos) < R * 0.995) {
        finalAlpha = 0.0;
      } else {
        pSize *= uVSize;
        float ringStripe = 0.5 + 0.5 * sin(rNorm * 36.0 + sSeed * 6.0);
        float lum = mix(0.84, 0.012, smoothstep(0.05, 0.48, rNorm));
        lum = mix(lum, 0.008, ringStripe * 0.64);
        col = vec3(lum);
        float fadeEnds = pow(sa, 0.23);
        float fadeIn = smoothstep(0.0, 0.035, rNorm);
        float fadeOut = 1.0 - smoothstep(0.78, 1.0, rNorm);
        float compressBoost = mix(1.0, 1.32, clamp((R - rRef) / 0.12, 0.0, 1.0));
        pSize *= 1.0 + uAudioKick * (0.055 + 0.10 * rNorm);
        finalAlpha = min(1.0, al * fadeEnds * fadeIn * fadeOut * (1.45 - tailFactor * 0.22) * compressBoost * uVAlpha * (1.0 + uAudioKick * 0.24));
      }
    } else if (kind < 3.5) {
      layerPass = 1.0;
      float innerOrOuter = jit > 0.45 ? 1.022 : 0.988;
      float ringR = R * (innerOrOuter + (rNorm - 0.5) * 0.022 + turb * 0.012 + uAudioKick * 0.009);
      float sideFlare = pow(abs(cos(ang)), 8.0);
      if (uCamFocus > 0.001) {
        vec2 dir = vec2(cos(ang), sin(ang));
        float theta = atan(dir.y, -dir.x);
        float edgeMask = smoothstep(-0.25, 0.85, -dir.x);
        float rw = (
          sin(theta * 6.0 + uVibTime * 3.1) * (uAudioKick * 0.0038 + 0.0005) +
          sin(theta * 13.0 - uVibTime * 5.4) * uAudioSub * 0.0023 +
          sin(theta * 21.0 + uVibTime * 7.8) * uAudioMid * 0.0014 +
          cos(theta * 31.0 - uVibTime * 9.2) * (uAudioKick * 0.0011 + uAudioSub * 0.0007)
        ) * uCamFocus * edgeMask;
        ringR -= rw;
      }
      pos = vec2(cos(ang) * ringR, sin(ang) * ringR - R * 0.005);
      if (uAudioSub > 0.0001) {
        pos += vec2(sin(uVibTime * 24.0 + sSeed * 80.0), cos(uVibTime * 28.0 + jit * 70.0)) * R * uAudioSub * 0.0042;
      }
      col = vec3(0.99, 0.99, 0.98);
      finalAlpha = al * (0.48 + sideFlare * 0.52) * (1.0 + uAudioKick * 0.22);
      pSize = sz * uPointScale * (0.72 + sideFlare * 0.48) * (1.0 + uAudioKick * 0.12);
    } else {
      layerPass = 0.0;
      vec2 uv = vec2(baseAng / 6.283185, rawRNorm);
      pos = (uv - 0.5) * vec2(aspect * 1.15, 1.15);
      pos.x += sin(uTime * 0.15 + sSeed * 20.0) * 0.006;
      pos.y += cos(uTime * 0.12 + sSeed * 15.0) * 0.006;
      if (length(pos) < R * 1.06) {
        finalAlpha = 0.0;
      } else {
        col = vec3(0.14);
        finalAlpha = al * 0.36;
        pSize = sz * 0.85;
      }
    }

    float focusExtraFade = mix(1.0, uCamFocus, isFocusExtra);
    float focusDensityBoost = mix(1.0, 1.28, uCamFocus);
    finalAlpha *= focusExtraFade * focusDensityBoost;

    if (abs(layerPass - uPass) > 0.1 || finalAlpha <= 0.01) {
      gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
      gl_PointSize = 0.0;
      vColor = vec4(0.0);
      return;
    }

    if (layerPass < 0.5 && uDark > 0.001) {
      vec3 lightDust = vec3(0.86, 0.86, 0.89) * (0.68 + (1.0 - min(1.0, col.r)) * 0.32);
      col = mix(col, lightDust, uDark);
      finalAlpha *= mix(1.0, 0.88, uDark);
    }

    pos.y += 0.01;
    float camZoom = mix(1.0, (0.333 * aspect) / R, uCamFocus);
    float camPanX = mix(0.0, 0.50 * aspect, uCamFocus);
    pos = pos * camZoom + vec2(camPanX, 0.0);
    vec2 clip = vec2(pos.x * 2.0 / aspect, pos.y * 2.0);
    gl_Position = vec4(clip, 0.0, 1.0);
    gl_PointSize = max(1.0, pSize * uSizeScale * uDpr * mix(1.0, 1.52, uCamFocus));
    vColor = vec4(col, min(0.96, finalAlpha));
  }
`;

const PART_FS = `
  precision highp float;
  varying vec4 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.12, d);
    gl_FragColor = vec4(vColor.rgb, vColor.a * soft);
  }
`;

export function BlackHoleCanvas({
  className = '',
  hoverPull = false,
  engineRef,
  isPlaying = false,
  focusLyrics = false,
  throttleBehindSheet = false,
  darkTheme = false,
  audioReactive = true,
  kickIntensity = 1.0,
  bassTremor = 1.0,
}: {
  className?: string;
  hoverPull?: boolean;
  engineRef?: MutableRefObject<AudioEngine | null>;
  isPlaying?: boolean;
  focusLyrics?: boolean;
  throttleBehindSheet?: boolean;
  darkTheme?: boolean;
  audioReactive?: boolean;
  kickIntensity?: number;
  bassTremor?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverPullRef = useRef(hoverPull);
  const isPlayingRef = useRef(isPlaying);
  const focusLyricsRef = useRef(focusLyrics);
  const throttleRef = useRef(throttleBehindSheet);
  const darkRef = useRef(darkTheme);
  const audioReactiveRef = useRef(audioReactive);
  const kickMulRef = useRef(kickIntensity);
  const bassMulRef = useRef(bassTremor);
  const redrawNowRef = useRef<(() => void) | null>(null);
  darkRef.current = darkTheme;
  audioReactiveRef.current = audioReactive;
  kickMulRef.current = kickIntensity;
  bassMulRef.current = bassTremor;
  useEffect(() => {
    hoverPullRef.current = hoverPull;
  }, [hoverPull]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    focusLyricsRef.current = focusLyrics;
  }, [focusLyrics]);
  useEffect(() => {
    throttleRef.current = throttleBehindSheet;
  }, [throttleBehindSheet]);
  useEffect(() => {
    darkRef.current = darkTheme;
    redrawNowRef.current?.();
  }, [darkTheme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', {
      antialias: true,
      alpha: false,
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
    const link = (vs: string, fs: string) => {
      const prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      return prog;
    };

    const sphereProg = link(SPHERE_VS, SPHERE_FS);
    const partProg = link(PART_VS, PART_FS);

    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    // Deterministic exact geometry matching user-approved preview
    let seed = 4219;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const pickVariedSize = (baseMin: number, fineRange: number, medMax: number, flakeMax: number): [number, number] => {
      const r = rnd();
      if (r < 0.62) return [baseMin + rnd() * fineRange, 1.0];
      if (r < 0.89) return [baseMin + fineRange + rnd() * (medMax - baseMin - fineRange), 0.92];
      if (r < 0.985) return [medMax + rnd() * (flakeMax - medMax), 0.55];
      return [flakeMax + rnd() * 1.5, 0.34];
    };

    const baseTotal = BH.hCount + BH.vCount + BH.RING_COUNT + BH.DUST_COUNT;
    const extraTotal = BH.EXTRA_H + BH.EXTRA_V + BH.EXTRA_RING + BH.EXTRA_DUST;
    const total = baseTotal + extraTotal;
    const data = new Float32Array(total * 4);
    const style = new Float32Array(total * 4);
    let cursor = 0;

    const push = (kind: number, rNorm: number, spd: number, sz: number, al: number) => {
      const idx = cursor * 4;
      data[idx] = rnd() * Math.PI * 2;
      data[idx + 1] = rNorm;
      data[idx + 2] = kind;
      data[idx + 3] = spd;
      style[idx] = sz;
      style[idx + 1] = al;
      style[idx + 2] = rnd();
      style[idx + 3] = rnd();
      cursor++;
    };

    for (let i = 0; i < BH.hCount; i++) {
      const rNorm = Math.pow(rnd(), 1.12);
      const spd = 0.24 + (1.0 - rNorm) * 0.58;
      const [rawSz, aMul] = pickVariedSize(0.38, 0.55, 1.85, 3.15);
      push(0, rNorm, spd, rawSz, (0.28 + Math.pow(rnd(), 1.15) * 0.56) * aMul);
    }

    for (let i = 0; i < BH.vCount; i++) {
      const kind = i % 2 === 0 ? 1 : 2;
      const zone = rnd();
      const rNorm = zone < BH.coreShare ? Math.pow(rnd(), 0.95) * 0.42 : 0.36 + Math.pow(rnd(), 1.35) * 0.64;
      const spd = 0.14 + (1.0 - rNorm) * 0.29;
      const [rawSz, aMul] = pickVariedSize(0.36, 0.49, 1.62, 2.72);
      push(kind, rNorm, spd, rawSz, (0.26 + Math.pow(rnd(), 1.12) * 0.56) * aMul);
    }

    for (let i = 0; i < BH.RING_COUNT; i++) {
      const rNorm = rnd();
      const spd = 0.58 + rnd() * 0.36;
      const [rawSz, aMul] = pickVariedSize(0.45, 0.42, 1.35, 2.1);
      push(3, rNorm, spd, rawSz, (0.55 + rnd() * 0.42) * aMul);
    }

    for (let i = 0; i < BH.DUST_COUNT; i++) {
      push(4, rnd(), 0.0, 0.6 + Math.pow(rnd(), 2.2) * 2.1, 0.2 + rnd() * 0.34);
    }

    // Extra dense particle layer revealed strictly during Lyrics Focus Mode (kind + 10)
    for (let i = 0; i < BH.EXTRA_H; i++) {
      const rNorm = Math.pow(rnd(), 1.08);
      const spd = 0.22 + (1.0 - rNorm) * 0.56;
      const [rawSz, aMul] = pickVariedSize(0.32, 0.50, 1.65, 2.75);
      push(10, rNorm, spd, rawSz, (0.26 + Math.pow(rnd(), 1.1) * 0.54) * aMul);
    }
    for (let i = 0; i < BH.EXTRA_V; i++) {
      const kind = i % 2 === 0 ? 11 : 12;
      const zone = rnd();
      const rNorm = zone < BH.coreShare ? Math.pow(rnd(), 0.92) * 0.42 : 0.34 + Math.pow(rnd(), 1.32) * 0.66;
      const spd = 0.12 + (1.0 - rNorm) * 0.28;
      const [rawSz, aMul] = pickVariedSize(0.30, 0.44, 1.48, 2.45);
      push(kind, rNorm, spd, rawSz, (0.24 + Math.pow(rnd(), 1.1) * 0.54) * aMul);
    }
    for (let i = 0; i < BH.EXTRA_RING; i++) {
      const rNorm = rnd();
      const spd = 0.54 + rnd() * 0.42;
      const [rawSz, aMul] = pickVariedSize(0.42, 0.40, 1.25, 1.95);
      push(13, rNorm, spd, rawSz, (0.58 + rnd() * 0.40) * aMul);
    }
    for (let i = 0; i < BH.EXTRA_DUST; i++) {
      push(14, rnd(), 0.0, 0.55 + Math.pow(rnd(), 2.0) * 1.9, 0.22 + rnd() * 0.36);
    }

    const dataBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, dataBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

    const styleBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, styleBuf);
    gl.bufferData(gl.ARRAY_BUFFER, style, gl.STATIC_DRAW);

    // Cache uniform & attribute locations once for silky 60fps
    const sLoc = {
      aPos: gl.getAttribLocation(sphereProg, 'aPos'),
      uRes: gl.getUniformLocation(sphereProg, 'uRes'),
      uR: gl.getUniformLocation(sphereProg, 'uR'),
      uEdgeSoft: gl.getUniformLocation(sphereProg, 'uEdgeSoft'),
      uHaloAmt: gl.getUniformLocation(sphereProg, 'uHaloAmt'),
      uRingGlow: gl.getUniformLocation(sphereProg, 'uRingGlow'),
      uRingThick: gl.getUniformLocation(sphereProg, 'uRingThick'),
      uFlareAmt: gl.getUniformLocation(sphereProg, 'uFlareAmt'),
      uAudioKick: gl.getUniformLocation(sphereProg, 'uAudioKick'),
      uAudioSub: gl.getUniformLocation(sphereProg, 'uAudioSub'),
      uAudioMid: gl.getUniformLocation(sphereProg, 'uAudioMid'),
      uVibTime: gl.getUniformLocation(sphereProg, 'uVibTime'),
      uCamFocus: gl.getUniformLocation(sphereProg, 'uCamFocus'),
      uDark: gl.getUniformLocation(sphereProg, 'uDark'),
    };
    const pLoc = {
      aData: gl.getAttribLocation(partProg, 'aData'),
      aStyle: gl.getAttribLocation(partProg, 'aStyle'),
      uRes: gl.getUniformLocation(partProg, 'uRes'),
      uR: gl.getUniformLocation(partProg, 'uR'),
      uTime: gl.getUniformLocation(partProg, 'uTime'),
      uInfall: gl.getUniformLocation(partProg, 'uInfall'),
      uPointScale: gl.getUniformLocation(partProg, 'uPointScale'),
      uSizeSpread: gl.getUniformLocation(partProg, 'uSizeSpread'),
      uCoreWidth: gl.getUniformLocation(partProg, 'uCoreWidth'),
      uTailSpread: gl.getUniformLocation(partProg, 'uTailSpread'),
      uVSize: gl.getUniformLocation(partProg, 'uVSize'),
      uVAlpha: gl.getUniformLocation(partProg, 'uVAlpha'),
      uHSize: gl.getUniformLocation(partProg, 'uHSize'),
      uHAlpha: gl.getUniformLocation(partProg, 'uHAlpha'),
      uHThick: gl.getUniformLocation(partProg, 'uHThick'),
      uHSpread: gl.getUniformLocation(partProg, 'uHSpread'),
      uHOffsetY: gl.getUniformLocation(partProg, 'uHOffsetY'),
      uSizeScale: gl.getUniformLocation(partProg, 'uSizeScale'),
      uDpr: gl.getUniformLocation(partProg, 'uDpr'),
      uPass: gl.getUniformLocation(partProg, 'uPass'),
      uHoverPull: gl.getUniformLocation(partProg, 'uHoverPull'),
      uAudioKick: gl.getUniformLocation(partProg, 'uAudioKick'),
      uAudioSub: gl.getUniformLocation(partProg, 'uAudioSub'),
      uAudioMid: gl.getUniformLocation(partProg, 'uAudioMid'),
      uVibTime: gl.getUniformLocation(partProg, 'uVibTime'),
      uCamFocus: gl.getUniformLocation(partProg, 'uCamFocus'),
      uDark: gl.getUniformLocation(partProg, 'uDark'),
    };

    let dpr = 1;
    let sizeScale = 1;
    let raf = 0;
    let time = BH.INITIAL_TIME;
    let vibTime = 0;
    let lastTs = performance.now();
    let lastRenderTs = 0;
    let pullVal = 0;
    let camFocus = 0;
    let audioKick = 0;
    let audioSub = 0;
    let audioMid = 0;
    let kickFloor = 0;
    const specBuf = new Uint8Array(new ArrayBuffer(512));

    const drawPass = (pass: number, count: number, rKick: number, rSub: number, rMid: number) => {
      gl.useProgram(partProg);
      gl.uniform2f(pLoc.uRes, canvas.width, canvas.height);
      gl.uniform1f(pLoc.uR, BH.holeR);
      gl.uniform1f(pLoc.uTime, time);
      gl.uniform1f(pLoc.uInfall, BH.infallAmt);
      gl.uniform1f(pLoc.uPointScale, BH.pointScale);
      gl.uniform1f(pLoc.uSizeSpread, BH.sizeSpread);
      gl.uniform1f(pLoc.uCoreWidth, BH.coreWidth);
      gl.uniform1f(pLoc.uTailSpread, BH.tailSpread);
      gl.uniform1f(pLoc.uVSize, BH.vSize);
      gl.uniform1f(pLoc.uVAlpha, BH.vAlpha);
      gl.uniform1f(pLoc.uHSize, BH.hSize);
      gl.uniform1f(pLoc.uHAlpha, BH.hAlpha);
      gl.uniform1f(pLoc.uHThick, BH.hThick);
      gl.uniform1f(pLoc.uHSpread, BH.hSpread);
      gl.uniform1f(pLoc.uHOffsetY, BH.hOffsetY);
      gl.uniform1f(pLoc.uSizeScale, sizeScale);
      gl.uniform1f(pLoc.uDpr, dpr);
      gl.uniform1f(pLoc.uPass, pass);
      gl.uniform1f(pLoc.uHoverPull, pullVal);
      gl.uniform1f(pLoc.uAudioKick, rKick);
      gl.uniform1f(pLoc.uAudioSub, rSub);
      gl.uniform1f(pLoc.uAudioMid, rMid);
      gl.uniform1f(pLoc.uVibTime, vibTime);
      gl.uniform1f(pLoc.uCamFocus, camFocus);
      gl.uniform1f(pLoc.uDark, darkRef.current ? 1.0 : 0.0);

      gl.bindBuffer(gl.ARRAY_BUFFER, dataBuf);
      gl.enableVertexAttribArray(pLoc.aData);
      gl.vertexAttribPointer(pLoc.aData, 4, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, styleBuf);
      gl.enableVertexAttribArray(pLoc.aStyle);
      gl.vertexAttribPointer(pLoc.aStyle, 4, gl.FLOAT, false, 0, 0);

      gl.drawArrays(gl.POINTS, 0, count);
    };

    const renderScene = (rKick: number, rSub: number, rMid: number) => {
      gl.disable(gl.BLEND);
      gl.useProgram(sphereProg);
      gl.uniform2f(sLoc.uRes, canvas.width, canvas.height);
      gl.uniform1f(sLoc.uR, BH.holeR);
      gl.uniform1f(sLoc.uEdgeSoft, BH.edgeSoft);
      gl.uniform1f(sLoc.uHaloAmt, BH.haloAmt);
      gl.uniform1f(sLoc.uRingGlow, BH.ringGlow);
      gl.uniform1f(sLoc.uRingThick, BH.ringThick);
      gl.uniform1f(sLoc.uFlareAmt, BH.flareAmt);
      gl.uniform1f(sLoc.uAudioKick, rKick);
      gl.uniform1f(sLoc.uAudioSub, rSub);
      gl.uniform1f(sLoc.uAudioMid, rMid);
      gl.uniform1f(sLoc.uVibTime, vibTime);
      gl.uniform1f(sLoc.uCamFocus, camFocus);
      gl.uniform1f(sLoc.uDark, darkRef.current ? 1.0 : 0.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(sLoc.aPos);
      gl.vertexAttribPointer(sLoc.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      // Only draw the extra focus-mode density vertices when camera is zoomed in
      const activeCount = camFocus > 0.001 ? total : baseTotal;
      drawPass(0.0, activeCount, rKick, rSub, rMid);
      drawPass(1.0, activeCount, rKick, rSub, rMid);
    };

    const resize = () => {
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, canvas.clientWidth);
      const ch = Math.max(1, canvas.clientHeight);
      const nextW = Math.max(1, Math.floor(cw * nextDpr));
      const nextH = Math.max(1, Math.floor(ch * nextDpr));
      if (nextW === canvas.width && nextH === canvas.height && nextDpr === dpr) return;
      dpr = nextDpr;
      sizeScale = Math.max(0.5, Math.min(cw, ch) / BH.REF_STAGE_H);
      canvas.width = nextW;
      canvas.height = nextH;
      gl.viewport(0, 0, canvas.width, canvas.height);
      // Re-draw synchronously right after buffer reallocation so resize never flashes a blank frame
      const focusVisScale = 1.0 - camFocus * 0.62;
      renderScene(audioKick * focusVisScale, audioSub * focusVisScale, audioMid * focusVisScale);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    redrawNowRef.current = () => {
      const focusVisScale = 1.0 - camFocus * 0.62;
      renderScene(audioKick * focusVisScale, audioSub * focusVisScale, audioMid * focusVisScale);
    };
    resize();

    const frame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      // When full-height frosted Library sheet covers the viewport, throttle WebGL to ~18fps
      // so scrolling long playlists/search results stays silky 60fps.
      const throttled = throttleRef.current && ts - lastRenderTs < 55;
      if (!document.hidden && !throttled) {
        lastRenderTs = ts;
        time += 0.0085 * BH.speedMul;
        vibTime += dt;
        const targetPull = hoverPullRef.current && !focusLyricsRef.current ? 1.0 : 0.0;
        pullVal += (targetPull - pullVal) * (targetPull > pullVal ? 0.042 : 0.038);

        // Smooth Interstellar camera glide toward left rim (1/3 screen width) for Lyrics Focus Mode
        const targetCam = focusLyricsRef.current ? 1.0 : 0.0;
        camFocus += (targetCam - camFocus) * (1 - Math.exp(-dt * 3.1));
        if (Math.abs(targetCam - camFocus) < 0.0006) camFocus = targetCam;

        // Pre-fader high-res FFT (512 bins, ~47 Hz/bin at 48kHz):
        // - Sustained sub-bass / 808 (~47..140 Hz, bins 1..2) -> particle tremor (uAudioSub)
        // - Punchy kick transient (~55..235 Hz, bins 1..4 minus adaptive floor) -> radial pulsation (uAudioKick)
        let tKick = 0;
        let tSub = 0;
        let tMid = 0;
        const eng = engineRef?.current;
        const applyGate = (raw: number, gate: number, curve: number) => {
          if (raw <= gate) return 0;
          const norm = (raw - gate) / Math.max(0.01, 1 - gate);
          return Math.min(1, Math.pow(Math.max(0, norm), curve));
        };
        if (audioReactiveRef.current && isPlayingRef.current && eng && eng.getSpectrum(specBuf)) {
          const subRaw = (specBuf[1] + specBuf[2]) / (2 * 255);
          const kickRaw = (specBuf[1] * 0.6 + specBuf[2] + specBuf[3] + specBuf[4] * 0.6) / (3.2 * 255);
          let mSum = 0;
          for (let i = 5; i < 18; i++) mSum += specBuf[i];
          const midRaw = mSum / (13 * 255);

          // Adaptive slow envelope separates sharp kick hits from sustained 808 bass drones
          kickFloor += (kickRaw - kickFloor) * (kickRaw > kickFloor ? 0.045 : 0.09);
          const kickDelta = Math.max(0, kickRaw - kickFloor * 0.88);
          const kickCombined = kickDelta * 2.1 + Math.max(0, kickRaw - 0.62) * 0.9;

          tSub = applyGate(subRaw, 0.42, 2.2);
          tKick = Math.min(1, Math.pow(Math.max(0, kickCombined), 1.35));
          tMid = applyGate(midRaw, 0.28, 1.5);
        } else {
          kickFloor *= 0.85;
        }
        // Fast punch & ultra-crisp snap-back on kicks; tighter stop on 808 sub-bass
        audioKick += (tKick - audioKick) * (tKick > audioKick ? 0.42 : 0.36);
        audioSub += (tSub - audioSub) * (tSub > audioSub ? 0.18 : 0.24);
        audioMid += (tMid - audioMid) * (tMid > audioMid ? 0.28 : 0.22);
        if (audioKick < 0.0005 && tKick === 0) audioKick = 0;
        if (audioSub < 0.0005 && tSub === 0) audioSub = 0;
        if (audioMid < 0.0005 && tMid === 0) audioMid = 0;

        // Calm down particle equalizer in zoomed-in Lyrics Focus Mode (zoom amplifies motion ~2.36x)
        const focusVisScale = 1.0 - camFocus * 0.62;
        const renderKick = audioKick * focusVisScale * kickMulRef.current;
        const renderSub = audioSub * focusVisScale * bassMulRef.current;
        const renderMid = audioMid * focusVisScale * (audioReactiveRef.current ? 1 : 0);
        renderScene(renderKick, renderSub, renderMid);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      redrawNowRef.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(dataBuf);
      gl.deleteBuffer(styleBuf);
      gl.deleteProgram(sphereProg);
      gl.deleteProgram(partProg);
    };
  }, []);

  return <canvas ref={canvasRef} className={`block h-full w-full ${className}`} />;
}
