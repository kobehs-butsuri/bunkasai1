"use client"

import { useEffect, useRef, type RefObject } from "react"
import gsap from "gsap"
import { introState } from "./intro-state"
import { runIconDraw } from "./draw-icon"
import { badgeIcons, badgeIconDuration } from "./badge-icons"

interface CinematicTransitionProps {
  slidesRef: RefObject<Array<HTMLElement | null>>
  tickerRef: RefObject<HTMLDivElement | null>
  heroVisualRef: RefObject<HTMLDivElement | null>
  onActiveSlideChange: (index: number) => void
}

interface TransitionUniforms {
  progress: WebGLUniformLocation | null
  resolution: WebGLUniformLocation | null
  time: WebGLUniformLocation | null
  apex: WebGLUniformLocation | null
  curvature: WebGLUniformLocation | null
  noiseIntensity: WebGLUniformLocation | null
  noiseConcentration: WebGLUniformLocation | null
  propagation: WebGLUniformLocation | null
  distortion: WebGLUniformLocation | null
  chromaticAberration: WebGLUniformLocation | null
  glitch: WebGLUniformLocation | null
  echo: WebGLUniformLocation | null
  echoPhase: WebGLUniformLocation | null
  sheen: WebGLUniformLocation | null
  sheenStrength: WebGLUniformLocation | null
  fxA: WebGLUniformLocation | null
  fxB: WebGLUniformLocation | null
  fxC: WebGLUniformLocation | null
  fxD: WebGLUniformLocation | null
}

const transitionColor = "#c60157"

const hexToGLSLVec3 = (hex: string) => {
  const value = hex.replace("#", "")
  const r = parseInt(value.slice(0, 2), 16) / 255
  const g = parseInt(value.slice(2, 4), 16) / 255
  const b = parseInt(value.slice(4, 6), 16) / 255
  return `vec3(${r}, ${g}, ${b})`
}

const vertexShaderSource = `
attribute vec2 position;
void main() {
    gl_Position = vec4(position, 0.0, 1.0);
}
`

const fragmentShaderSource = `
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uProgress;
uniform vec2 uApex;
uniform float uCurvature;
uniform float uNoiseIntensity;
uniform float uNoiseConcentration;
uniform float uPropagation;
uniform float uDistortion;
uniform float uChromaticAberration;
uniform float uGlitch;
uniform float uEcho;
uniform float uEchoPhase;
uniform float uSheen;
uniform float uSheenStrength;
// Glitch bursts (all 0 at rest). uFxA = block, tracking, static, smear / uFxB = interlace, slice, rgb, seed
// uFxC = block region (centre xy, half-size zw) / uFxD = tracking y, tracking height, smear x, smear width
uniform vec4 uFxA;
uniform vec4 uFxB;
uniform vec4 uFxC;
uniform vec4 uFxD;

const vec3 solidFill = ${hexToGLSLVec3(transitionColor)};



float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

// The fill is not a flat colour: a faint top-to-bottom depth, fine print-like grain, and a soft
// sheen band that travels across it while the shape moves (strength is 0 at rest, so the final circle is calm).
vec3 shadeFill(vec2 uv, vec2 fragCoord, float aspect) {
    float depth = 1.0 + 0.05 * (uv.y - 0.5);
    float grain = (hash(fragCoord * 0.7 + 17.0) - 0.5) * 0.03;
    float diagonal = uv.x * aspect * 0.75 + uv.y * 0.65;
    float band = (diagonal - mix(-0.5, 2.0, uSheen)) / 0.22;
    float sheen = exp(-band * band) * 0.12 * uSheenStrength;
    return clamp(solidFill * depth + grain + vec3(sheen, sheen * 0.7, sheen * 0.85), 0.0, 1.0);
}

vec2 channelDisplacement(vec2 edgePoint, float time, float seed) {
    float direction = noise(edgePoint * 4.2 + vec2(seed * 13.0 + time * 0.22, seed * 2.1 + time * 0.15)) * 6.2831853;
    float magnitude = mix(0.0, 0.023, noise(edgePoint * 7.0 + vec2(seed * 5.0 + time * 0.18, seed * 11.0 + time * 0.12)));
    return vec2(cos(direction), sin(direction)) * magnitude;
}

vec4 shapeFragment(vec2 uv, float aspect) {
    float progress = clamp(uProgress, 0.0, 1.0);
    // Glitch bursts push the edge effects up for a moment, even on the finished circle.
    float chroma = uChromaticAberration * (1.0 + 0.9 * uFxB.z);
    float glitchAmount = max(uGlitch, uFxB.y * 0.9 + uFxB.z * 0.5);

    // The whole shape is ONE family of circular arcs described by a signed curvature k:
    //   k < 0 hanging catenary (smile) / k = 0 flat / k > 0 dome, and finally the circle.
    // Because nothing is switched or cross-faded between shapes, every in-between frame is
    // simply a pass-through point of the same continuous path.
    // Coordinates are relative to the arc apex, in screen-height units.
    float ax = (uv.x - uApex.x) * aspect;
    float ay = uv.y - uApex.y;
    float k = uCurvature;
    float arcRoot = sqrt((1.0 + k * ay) * (1.0 + k * ay) + k * k * ax * ax);
    // Signed distance to the arc (exact circle SDF for k > 0, stable for k -> 0).
    float baseDistance = (2.0 * ay + k * (ax * ax + ay * ay)) / (1.0 + arcRoot);
    // A hanging arc is the lower part of a circle whose centre is above it: fill only below the centre.
    if (k < -0.0001) {
        baseDistance = max(baseDistance, ay + 1.0 / k);
    }

    vec3 fillColor = shadeFill(uv, gl_FragCoord.xy, aspect);

    // Hairline contours that drift away from the edge like ripples while the shape travels.
    // They are drawn outside the fill only, and fade in/out smoothly with uEcho.
    float echoAlpha = 0.0;
    if (uEcho > 0.001 && baseDistance > 0.0) {
        float lineWidth = 1.0 / uResolution.y;
        float phase = fract(uEchoPhase);
        for (int i = 0; i < 4; i++) {
            float travel = float(i) + phase;
            float lineDistance = 0.02 + travel * 0.042;
            float fade = smoothstep(0.0, 0.7, travel) * (1.0 - travel / 4.0);
            float line = 1.0 - smoothstep(0.5 * lineWidth, 1.5 * lineWidth, abs(baseDistance - lineDistance));
            echoAlpha = max(echoAlpha, line * fade * 0.6);
        }
        echoAlpha *= uEcho;
        // A very soft glow hugging the edge while it moves.
        echoAlpha = max(echoAlpha, uEcho * 0.09 * exp(-baseDistance * 28.0));
    }

    // Far from the edge nothing but the flat fill (and the contour lines) can change, so skip the expensive noise.
    float guardBand = 0.04 + 0.023 * chroma * max(1.0, glitchAmount);
    if (abs(baseDistance) > guardBand) {
        return baseDistance < 0.0 ? vec4(fillColor, 1.0) : vec4(solidFill, echoAlpha);
    }

    // Eased in over wide windows so that none of these effects pops on or off.
    float circleBlend = smoothstep(0.25, 1.5, k);
    float edgeVisibility = smoothstep(0.3, 0.7, progress);
    float liquidNoiseProgress = smoothstep(0.55, 0.92, progress);

    float curveX = clamp((uv.x - uApex.x) * 2.0, -1.0, 1.0);
    float edgeMask = 1.0 - smoothstep(0.005, 0.03, abs(baseDistance));
    // Outward normal of the arc; valid for every curvature and equal to the old circle normal for k > 0.
    vec2 arcNormal = vec2(k * ax, 1.0 + k * ay) / max(arcRoot, 0.0001);
    vec2 edgePoint = mix(vec2(curveX, 0.0), arcNormal, circleBlend);
    vec2 warp = vec2(
        noise(edgePoint * 3.2 + vec2(uTime * 0.16, 0.0)),
        noise(edgePoint * 3.2 + vec2(5.2, 1.3 + uTime * 0.16))
    ) - 0.5;
    vec2 warpedPoint = edgePoint + warp * 0.18;
    float broadField = noise(warpedPoint * 8.0 + vec2(uPropagation * 1.4, uTime * 0.26));
    float detailField = noise(warpedPoint * 22.0 + vec2(2.4, uTime * 0.44));
    float microField = noise(warpedPoint * 48.0 + vec2(7.1 + uPropagation * 0.9, uTime * 0.68));
    float ridgeField = 1.0 - abs(2.0 * broadField - 1.0);
    float contourField = mix(broadField, ridgeField, 0.38);
    contourField = mix(contourField, detailField, 0.25);
    contourField = mix(contourField, microField, 0.22);
    float steppedContour = floor(contourField * 9.0) / 8.0;
    contourField = mix(contourField, steppedContour, 0.4);
    float organicDistortion = (contourField - 0.5) * 0.03 * uNoiseIntensity * uDistortion * liquidNoiseProgress * edgeMask;

    float glitchCell = floor(gl_FragCoord.x / 8.0);
    float columnNoise = noise(vec2(glitchCell * 0.31, uTime * 0.38 + uPropagation * 0.14));
    float glitchColumn = smoothstep(0.70, 0.97, columnNoise);
    float steppedColumn = floor(columnNoise * 5.0) / 4.0;
    float digitalEdgeMask = 1.0 - smoothstep(0.004, 0.03, abs(baseDistance));
    float verticalOffset = (mix(columnNoise, steppedColumn, 0.62) - 0.5) * 0.045 * glitchColumn * glitchAmount * digitalEdgeMask;
    float distortedDistance = baseDistance + organicDistortion + verticalOffset;
    float edgeWidth = 0.0011 + uNoiseConcentration * 0.00075;
    float baseFill = 1.0 - smoothstep(-edgeWidth, edgeWidth, baseDistance);
    float chromaVisibility = max(max(edgeVisibility, glitchColumn * glitchAmount), uFxB.z * 0.7);
    vec2 edgeNormal = arcNormal;
    vec2 redShift = channelDisplacement(edgePoint, uTime, 3.0) * chroma * chromaVisibility;
    vec2 greenShift = channelDisplacement(edgePoint, uTime, 19.0) * chroma * chromaVisibility;
    vec2 blueShift = channelDisplacement(edgePoint, uTime, 47.0) * chroma * chromaVisibility;
    float redOffset = dot(redShift, edgeNormal);
    float greenOffset = dot(greenShift, edgeNormal);
    float blueOffset = dot(blueShift, edgeNormal);
    redOffset = min(redOffset, 0.0) + max(redOffset, 0.0) * 0.42;
    greenOffset = min(greenOffset, 0.0) + max(greenOffset, 0.0) * 0.42;
    blueOffset = min(blueOffset, 0.0) + max(blueOffset, 0.0) * 0.42;
    float redFill = 1.0 - smoothstep(-edgeWidth, edgeWidth, distortedDistance + redOffset);
    float greenFill = 1.0 - smoothstep(-edgeWidth, edgeWidth, distortedDistance + greenOffset);
    float blueFill = 1.0 - smoothstep(-edgeWidth, edgeWidth, distortedDistance + blueOffset);
    baseFill = min(redFill, min(greenFill, blueFill));
    float redLayer = abs(redFill - baseFill);
    float greenLayer = abs(greenFill - baseFill);
    float blueLayer = abs(blueFill - baseFill);
    vec3 additiveOverlay = vec3(redLayer, greenLayer, blueLayer);
    float overlayAlpha = max(redLayer, max(greenLayer, blueLayer));
    vec3 premultipliedColor = fillColor * baseFill + additiveOverlay;
    float alpha = clamp(baseFill + overlayAlpha, 0.0, 1.0);
    vec3 color = clamp(premultipliedColor / max(alpha, 0.0001), 0.0, 1.0);

    float finalAlpha = clamp(alpha + echoAlpha * (1.0 - alpha), 0.0, 1.0);
    vec3 finalColor = mix(fillColor, color, clamp(alpha * 4.0, 0.0, 1.0));
    return vec4(finalColor, finalAlpha);
}

vec4 overlay(vec4 under, vec3 color, float amount) {
    float outAlpha = amount + under.a * (1.0 - amount);
    vec3 outColor = (color * amount + under.rgb * under.a * (1.0 - amount)) / max(outAlpha, 0.0001);
    return vec4(outColor, outAlpha);
}

// Digital video faults drawn over the whole screen (everything is 0 unless a burst is running).
vec4 glitchOverlay(vec2 uv) {
    vec4 result = vec4(0.0);
    vec2 frag = gl_FragCoord.xy;
    float seed = uFxB.w;
    float unit = uResolution.y / 900.0;

    // Macroblock corruption: grid cells inside a rectangle are replaced by flat colours, like broken compression.
    if (uFxA.x > 0.001) {
        vec2 d = abs(uv - uFxC.xy) / max(uFxC.zw, vec2(0.001));
        if (max(d.x, d.y) < 1.0) {
            vec2 cell = floor(frag / (22.0 * unit));
            float on = step(0.5, hash(cell + seed * 7.13)) * uFxA.x;
            float pick = hash(cell * 1.73 + seed * 3.7);
            vec3 blockColor = pick < 0.26 ? vec3(0.78, 0.0, 0.34)
                : (pick < 0.46 ? vec3(0.0, 0.88, 0.72)
                : (pick < 0.64 ? vec3(0.98)
                : (pick < 0.78 ? vec3(0.06)
                : (pick < 0.9 ? vec3(0.1, 0.95, 0.45) : vec3(0.9, 0.1, 0.7)))));
            result = overlay(result, blockColor, on * 0.8);
        }
    }

    // VHS tracking bar: a noisy band sweeping down the screen with cyan/magenta fringes at its edges.
    if (uFxA.y > 0.001) {
        float dy = (uv.y - uFxD.x) / max(uFxD.y, 0.001);
        if (abs(dy) < 1.35) {
            float inBand = 1.0 - step(1.0, abs(dy));
            float row = floor(frag.y / (2.0 * unit));
            float streak = step(0.55, hash(vec2(row, seed * 2.9)));
            float grain = hash(frag + seed * 91.0);
            result = overlay(result, vec3(0.93), inBand * uFxA.y * (0.1 + 0.4 * streak * grain));
            float edge = 1.0 - smoothstep(0.0, 0.1, abs(abs(dy) - 1.0));
            vec3 fringe = dy > 0.0 ? vec3(0.9, 0.1, 0.6) : vec3(0.0, 0.9, 0.9);
            result = overlay(result, fringe, edge * 0.55 * uFxA.y);
        }
    }

    // Static: sparse snow and a few horizontal dropout lines.
    if (uFxA.z > 0.001) {
        float snow = hash(frag + seed * 57.3);
        float line = step(0.93, hash(vec2(floor(frag.y / (3.0 * unit)), seed * 5.1)));
        result = overlay(result, vec3(snow > 0.5 ? 1.0 : 0.05), uFxA.z * (0.14 * step(0.55, snow) + 0.3 * line));
    }

    // Pixel stretch: vertical colour streaks inside a horizontal range, like smeared pixels.
    if (uFxA.w > 0.001) {
        if (uv.x >= uFxD.z && uv.x <= uFxD.z + uFxD.w) {
            float column = floor(frag.x / (7.0 * unit));
            float top = 0.25 + 0.65 * hash(vec2(column, seed * 1.3));
            float length = 0.15 + 0.6 * hash(vec2(column * 1.7, seed * 2.3));
            float inStreak = step(uv.y, top) * step(top - length, uv.y);
            float live = step(0.35, hash(vec2(column * 3.1, seed)));
            float pick = hash(vec2(column, seed * 4.1));
            vec3 streak = pick < 0.34 ? vec3(0.78, 0.0, 0.34) : (pick < 0.62 ? vec3(0.0, 0.85, 0.8) : (pick < 0.84 ? vec3(0.98) : vec3(0.08)));
            result = overlay(result, streak, live * inStreak * uFxA.w * 0.85);
        }
    }

    // Interlace flicker: alternating dark lines plus a slow rolling bar.
    if (uFxB.x > 0.001) {
        float line = step(0.5, fract((frag.y + seed * 7.0) / (4.0 * unit)));
        float roll = smoothstep(0.0, 0.5, fract(uv.y * 0.5 - seed * 0.07));
        result = overlay(result, vec3(0.0), uFxB.x * (0.1 * line + 0.06 * roll));
    }

    return result;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float aspect = uResolution.x / uResolution.y;
    vec2 shapeUv = uv;
    // Slice tearing: horizontal bands of the shape slide sideways by random amounts.
    if (uFxB.y > 0.001) {
        float band = floor(uv.y * 26.0);
        float picked = step(0.62, hash(vec2(band, uFxB.w * 1.37)));
        shapeUv.x += (hash(vec2(band * 1.9, uFxB.w)) - 0.5) * 0.16 * picked * uFxB.y;
        // ...and vertical strips slide up/down, which is what tears the (nearly horizontal) bottom band.
        float strip = floor(uv.x * 34.0);
        float pickedStrip = step(0.7, hash(vec2(strip, uFxB.w * 2.1)));
        shapeUv.y += (hash(vec2(strip * 1.3, uFxB.w + 9.0)) - 0.5) * 0.07 * pickedStrip * uFxB.y;
    }
    vec4 color = shapeFragment(shapeUv, aspect);
    if (uFxA.x + uFxA.y + uFxA.z + uFxA.w + uFxB.x > 0.001) {
        vec4 glitch = glitchOverlay(uv);
        color = overlay(color, glitch.rgb, glitch.a);
    }
    gl_FragColor = color;
}
`

function compileShader(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const x = clamp01((value - edge0) / (edge1 - edge0))
  return x * x * (3 - 2 * x)
}
const sineInOut = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x))

// 全体の時間配分。円が画面の下端から離れる(=円として閉じる)のは全体の約6割で、
// 残りの約4割は減速しながら最終位置へ着地する。
const transitionDuration = 0.6
// Beta(2,3) の累積分布。立ち上がりは滑らかに加速し、約1/3で最速になり、終端では
// 速度も加速度も0になる非対称イージング(終盤を長く、柔らかく着地させる)。
const settleEase = (t: number) => {
  const x = clamp01(t)
  return x * x * (6 - 8 * x + 3 * x * x)
}

// ヒーロー→開催情報の切り替えは、円が画面中央を覆っている区間(時間比)に収める。
// 覆われている間に入れ替えが終わるので、円が引いて画面が現れるときに前のスライドが残らない。
const contentSwapStart = 0.36
const contentSwapEnd = 0.52
const heroShrinkStart = 0.56

// 右端のレール(スクロールバーの代わり)の目盛り位置。
const railTop = 12
const railStep = 49
const tickY = (index: number) => railTop + index * railStep
const badgeLabelsEn = ["Home", "Information", "News", "Access", "Links"]

// ---- 映像不良(グリッチ)の演出 ----
// 待機中にランダムな間隔で、下の種類のどれか1つ(たまに2つ続けて)が短時間だけ起きる。
// 点滅の激しい演出は光過敏の人に負担になるため、prefers-reduced-motion では一切起こさない。
// また、ネガ反転のように明暗が大きく変わるものは数が少なく、20秒以上あけないと起きない。
const glitchConfig = {
  minDelay: 3500, // 次に起きるまでの間隔(ms)の下限
  maxDelay: 9500, // 同・上限
  clusterChance: 0.22, // 続けてもう一発起きる確率
  negativeCooldown: 20000,
  // グリッチを出すスライド(0 = 01 のホームだけ)。情報を読んでもらうスライドでは起こさない。
  slideIndex: 0,
}

type GlitchKind = "rgb" | "slice" | "block" | "tracking" | "static" | "smear" | "negative" | "stutter" | "interlace"

// weight: 出やすさ / duration: 続く時間(ms)の範囲
const glitchKinds: ReadonlyArray<{ kind: GlitchKind; weight: number; duration: readonly [number, number] }> = [
  { kind: "rgb", weight: 18, duration: [160, 340] }, // RGBチャンネルのずれ(色収差)
  { kind: "slice", weight: 18, duration: [180, 380] }, // 横帯のずれ(スキャンの乱れ)
  { kind: "block", weight: 14, duration: [200, 420] }, // 圧縮ブロックの崩れ(データモッシュ風)
  { kind: "tracking", weight: 12, duration: [320, 620] }, // VHSのトラッキングノイズ帯
  { kind: "static", weight: 8, duration: [120, 260] }, // 砂嵐
  { kind: "smear", weight: 10, duration: [200, 420] }, // ピクセルの引き伸ばし
  { kind: "negative", weight: 4, duration: [60, 110] }, // ネガ反転(一瞬)
  { kind: "stutter", weight: 8, duration: [220, 420] }, // コマ飛び・フリーズ
  { kind: "interlace", weight: 8, duration: [260, 520] }, // 走査線のちらつき
]

interface GlitchBurst {
  kind: GlitchKind
  start: number
  duration: number
  seed: number
  strength: number
  hold: boolean // プレビュー用: 強さを一定に保つ
  cx: number
  cy: number
  hx: number
  hy: number
  trackH: number
  smearX: number
  smearW: number
}

const hash1 = (x: number) => {
  const v = Math.sin(x * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

// DOM(文字やロゴ)に掛ける SVG フィルター: 横帯のずれ + RGBチャンネルのずれ。
// 強さは属性(scale / dx)で動かす。0 のときは何も変えない。
const glitchFilterMarkup = `<svg width="0" height="0" focusable="false" aria-hidden="true">
  <filter id="fx-dom-glitch" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feFlood data-fx="paper" flood-color="#ffffff" result="paper"/>
    <feComposite in="SourceGraphic" in2="paper" operator="over" result="flat"/>
    <feTurbulence data-fx="turbulence" type="fractalNoise" baseFrequency="0 0.032" numOctaves="1" seed="1" result="noise"/>
    <feComponentTransfer in="noise" result="bands">
      <feFuncR type="discrete" tableValues="0.5 0.05 0.95 0.5 0.2 0.8 0.5 0.35"/>
      <feFuncG type="linear" slope="0" intercept="0.5"/>
      <feFuncB type="linear" slope="0" intercept="0.5"/>
      <feFuncA type="linear" slope="0" intercept="1"/>
    </feComponentTransfer>
    <feDisplacementMap data-fx="displace" in="flat" in2="bands" scale="0" xChannelSelector="R" yChannelSelector="G" result="torn"/>
    <feColorMatrix in="torn" type="matrix" values="1 0 0 0 0  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0" result="red"/>
    <feOffset data-fx="offsetRed" in="red" dx="0" dy="0" result="redShifted"/>
    <feColorMatrix in="torn" type="matrix" values="0 0 0 0 1  0 1 0 0 0  0 0 0 0 1  0 0 0 1 0" result="green"/>
    <feColorMatrix in="torn" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 1 0 0  0 0 0 1 0" result="blue"/>
    <feOffset data-fx="offsetBlue" in="blue" dx="0" dy="0" result="blueShifted"/>
    <feBlend in="redShifted" in2="green" mode="multiply" result="redGreen"/>
    <feBlend in="redGreen" in2="blueShifted" mode="multiply"/>
  </filter>
</svg>`

type CurveKeys = ReadonlyArray<readonly [number, number]>

// 通過点(キー)を滑らかにつなぐ単調3次エルミート補間(PCHIP)。
// 各通過点で速度が連続し、行き過ぎ(オーバーシュート)もしない。両端の速度は0。
function createCurve(keys: CurveKeys) {
  const n = keys.length
  const xs = keys.map((key) => key[0])
  const ys = keys.map((key) => key[1])
  const h: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i])
    m.push((ys[i + 1] - ys[i]) / h[i])
  }
  const d: number[] = new Array(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] > 0) {
      const w1 = 2 * h[i] + h[i - 1]
      const w2 = h[i] + 2 * h[i - 1]
      d[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i])
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (x > xs[i + 1]) i++
    const t = (x - xs[i]) / h[i]
    const t2 = t * t
    const t3 = t2 * t
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h[i] * d[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h[i] * d[i + 1]
    )
  }
}

// 経路上の位置 u(0〜1)に対するエフェクト強度の通過点。u=0.4 は旧実装の「円への変形開始」に相当する。
const effectCurves = {
  noiseIntensity: createCurve([[0, 0.55], [0.4, 1.35], [1, 1.18]]),
  noiseConcentration: createCurve([[0, 0.08], [0.4, 1.7], [1, 0.95]]),
  propagation: createCurve([[0, 0], [0.4, 0.58], [1, 1]]),
  distortion: createCurve([[0, 0.015], [0.4, 1.2], [1, 0.95]]),
  chromaticAberration: createCurve([[0, 0.85], [0.4, 1.5], [1, 1.25]]),
  // グリッチは変形の山場(u=0.55)で最大になり、円が閉じきる前(u=0.8)までに滑らかに消える。
  glitch: createCurve([[0, 0.55], [0.4, 0.75], [0.55, 1], [0.8, 0], [1, 0]]),
}

// 画面サイズに依存する経路の端点。リサイズ・回転のたびに計算し直す。
function computeGeometry() {
  const width = window.innerWidth
  const height = window.innerHeight
  const aspect = width / height
  const arcSagitta = 0.07
  const halfChord = aspect / 2
  // 画面の左右端でちょうど arcSagitta だけ垂れる(持ち上がる)円弧の曲率。
  const edgeCurvature = (2 * arcSagitta) / (halfChord * halfChord + arcSagitta * arcSagitta)
  const initialHeroEdge = 1 - (height - (width >= 768 ? 80 : 64)) / height
  const finalRadius = Math.min(0.17, aspect * 0.36)
  const isMobile = width < 768
  // モバイルでは円を下側に置く。円の中の文字(中心から下へ半径の約0.6倍まで)が下部ツールバー(64px)に
  // かぶらない高さを中心にし、円の下端はツールバーの裏(画面外)にはみ出してよい。
  const mobileCenterY = (64 + 8 + 0.6 * finalRadius * height) / height
  const finalCircleCenterY = isMobile ? mobileCenterY : 0.735
  // 曲率κは κ = edgeCurvature * sinh(s) で表し、s を直線的に動かす。
  // こうすると κ=0(平ら)を滑らかに通過し、その後は半径が一定比率で縮むので、円が閉じる速さが偏らない。
  return {
    aspect,
    finalRadius,
    finalCircleCenterY,
    edgeCurvature,
    curvatureStart: -Math.asinh(1),
    curvatureEnd: Math.asinh(1 / finalRadius / edgeCurvature),
    arcStartY: initialHeroEdge + 0.08,
    circleTopY: finalCircleCenterY + finalRadius,
    finalCircleX: Math.min(0.5, finalRadius / aspect + 0.045),
  }
}

export default function CinematicTransition({ slidesRef, tickerRef, heroVisualRef, onActiveSlideChange }: CinematicTransitionProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const badgeRef = useRef<HTMLDivElement>(null)
  const cueRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const captionRef = useRef<HTMLDivElement>(null)
  const activeSlideRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    const railRoot = railRef.current
    const badgeRoot = badgeRef.current
    const cueRoot = cueRef.current
    const frameRoot = frameRef.current
    const captionRoot = captionRef.current
    const heroVisual = heroVisualRef.current
    const tickerRoot = tickerRef.current
    const slides = slidesRef.current
    if (!canvas || !railRoot || !badgeRoot || !cueRoot || !frameRoot || !captionRoot || !heroVisual || !tickerRoot || slides.length < 5 || slides.some((slide) => !slide)) return

    const slideElements = slides as HTMLElement[]
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      premultipliedAlpha: false,
    })

    let vertexShader: WebGLShader | null = null
    let fragmentShader: WebGLShader | null = null
    let program: WebGLProgram | null = null
    let buffer: WebGLBuffer | null = null
    let uniforms: TransitionUniforms | null = null
    let shaderReady = false

    if (gl) {
      vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexShaderSource)
      fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource)
      if (vertexShader && fragmentShader) {
        program = gl.createProgram()
        if (program) {
          gl.attachShader(program, vertexShader)
          gl.attachShader(program, fragmentShader)
          gl.linkProgram(program)
          shaderReady = Boolean(gl.getProgramParameter(program, gl.LINK_STATUS))
        }
      }

      if (shaderReady && program) {
        const linkedProgram = program
        gl.useProgram(linkedProgram)
        buffer = gl.createBuffer()
        if (buffer) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
          const position = gl.getAttribLocation(linkedProgram, "position")
          gl.enableVertexAttribArray(position)
          gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
          const uniform = (name: string) => gl.getUniformLocation(linkedProgram, name)
          uniforms = {
            progress: uniform("uProgress"),
            resolution: uniform("uResolution"),
            time: uniform("uTime"),
            apex: uniform("uApex"),
            curvature: uniform("uCurvature"),
            noiseIntensity: uniform("uNoiseIntensity"),
            noiseConcentration: uniform("uNoiseConcentration"),
            propagation: uniform("uPropagation"),
            distortion: uniform("uDistortion"),
            chromaticAberration: uniform("uChromaticAberration"),
            glitch: uniform("uGlitch"),
            echo: uniform("uEcho"),
            echoPhase: uniform("uEchoPhase"),
            sheen: uniform("uSheen"),
            sheenStrength: uniform("uSheenStrength"),
            fxA: uniform("uFxA"),
            fxB: uniform("uFxB"),
            fxC: uniform("uFxC"),
            fxD: uniform("uFxD"),
          }
        } else {
          shaderReady = false
        }
      } else {
        shaderReady = false
      }
    }

    let geometry = computeGeometry()
    const values = {
      progress: 0,
      apexX: 0.5,
      apexY: geometry.arcStartY,
      curvature: -geometry.edgeCurvature,
      noiseIntensity: 0.55,
      noiseConcentration: 0.08,
      propagation: 0,
      distortion: 0.015,
      chromaticAberration: 0.85,
      glitch: 0.55,
      echo: 0,
      echoPhase: 0,
      sheen: 0,
      sheenStrength: 0,
      fxBlock: 0,
      fxTrack: 0,
      fxStatic: 0,
      fxSmear: 0,
      fxInterlace: 0,
      fxSlice: 0,
      fxRgb: 0,
      fxSeed: 0,
      fxRegion: [0.5, 0.5, 0.2, 0.1],
      fxTrackY: 0,
      fxTrackH: 0.1,
      fxSmearX: 0.2,
      fxSmearW: 0.15,
      fxFreeze: false,
      // 導入演出: 0 のとき下端のバンドは画面の外にあり、1 で定位置に収まる。
      intro: introState.played || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0,
    }
    // 最初の遷移の時間(0〜1)。GSAP はこれだけを動かし、形・エフェクト・スライドはすべてここから導く。
    const clock = { t: 0 }
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const previousHtmlOverflow = document.documentElement.style.overflow
    const previousBodyOverflow = document.body.style.overflow
    let animationFrame = 0
    let lastFrame = 0
    let lastTimestamp = 0
    let shaderTime = 0
    let disposed = false
    let isTransitioning = false
    let wheelDelta = 0 // 端を越えたスクロール量(符号つき。正 = 下/次へ向かう方向)
    let touchStartX = 0
    let touchStartY = 0
    let touchConsumed = false
    let cooldownUntil = 0
    let firstTransitionTarget = 1
    let introActive = false
    let bursts: GlitchBurst[] = []

    document.documentElement.style.overflow = "hidden"
    document.body.style.overflow = "hidden"
    window.scrollTo(0, 0)

    // ---- 右端のレール(スクロールバーがあった場所)と、円の中の章バッジ ----
    // どちらも SVG の明示的な色で描く(globals.css の `*` リセットの影響を受けない)。
    const accent = transitionColor
    const slideLabelsJa = slideElements.map((slide) => slide.getAttribute("aria-label") ?? "")
    const formatIndex = (index: number) => String(index + 1).padStart(2, "0")
    const pick = <T extends Element>(root: ParentNode, selector: string) => root.querySelector(selector) as T

    railRoot.innerHTML = `<svg width="36" height="220" viewBox="0 0 36 220" style="overflow:visible">
      <line x1="28" x2="28" y1="${tickY(0)}" y2="${tickY(4)}" stroke="#111" stroke-opacity="0.16" stroke-width="1"/>
      <line data-rail-fill x1="28" x2="28" y1="${tickY(0)}" y2="${tickY(0)}" stroke="${accent}" stroke-width="1.5" stroke-linecap="round"/>
      ${[0, 1, 2, 3, 4].map((index) => `<line x1="23" x2="28" y1="${tickY(index)}" y2="${tickY(index)}" stroke="#111" stroke-opacity="0.35" stroke-width="1"/>`).join("")}
      <circle data-rail-halo cx="28" cy="${tickY(0)}" r="7" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="1"/>
      <circle data-rail-thumb cx="28" cy="${tickY(0)}" r="3.5" fill="${accent}"/>
      <text data-rail-num x="16" y="${tickY(0) + 3.5}" text-anchor="end" font-size="10" font-weight="600" letter-spacing="1" fill="${accent}">01</text>
    </svg>`
    const railFill = pick<SVGLineElement>(railRoot, "[data-rail-fill]")
    const railHalo = pick<SVGCircleElement>(railRoot, "[data-rail-halo]")
    const railThumb = pick<SVGCircleElement>(railRoot, "[data-rail-thumb]")
    const railNum = pick<SVGTextElement>(railRoot, "[data-rail-num]")
    const railState = { y: tickY(0) }

    const applyRail = () => {
      const y = String(railState.y)
      railFill.setAttribute("y2", y)
      railHalo.setAttribute("cy", y)
      railThumb.setAttribute("cy", y)
      railNum.setAttribute("y", String(railState.y + 3.5))
    }

    const moveRail = (index: number, duration: number) => {
      railNum.textContent = formatIndex(index)
      gsap.killTweensOf(railState)
      gsap.to(railState, { y: tickY(index), duration, ease: "power3.inOut", onUpdate: applyRail })
    }

    const labelMarkup = (name: string) => `<g data-label="${name}">
        <text data-num x="0" text-anchor="middle" font-weight="700" fill="#fff"></text>
        <line data-rule stroke="#fff" stroke-opacity="0.7" stroke-width="0"/>
        <text data-en x="0" text-anchor="middle" font-weight="600" fill="#fff"></text>
        <text data-jp x="0" text-anchor="middle" fill="#fff" fill-opacity="0.85"></text>
        <svg data-icon viewBox="0 0 48 48" fill="none" style="overflow:visible"></svg>
      </g>`
    badgeRoot.innerHTML = `<div class="fx-badge-anchor"><svg width="1" height="1" style="overflow:visible">
      <defs><clipPath id="fx-badge-clip"><circle data-clip cx="0" cy="0" r="100"/></clipPath></defs>
      <circle data-ring cx="0" cy="0" r="100" fill="none" stroke="${accent}" stroke-width="1" opacity="0"/>
      <circle data-ring cx="0" cy="0" r="100" fill="none" stroke="${accent}" stroke-width="1" opacity="0"/>
      <g clip-path="url(#fx-badge-clip)">${labelMarkup("a")}${labelMarkup("b")}</g>
    </svg></div>`
    const badgeAnchor = pick<HTMLElement>(badgeRoot, ".fx-badge-anchor")
    const badgeClip = pick<SVGCircleElement>(badgeRoot, "[data-clip]")
    const badgeRings = Array.from(badgeRoot.querySelectorAll<SVGCircleElement>("[data-ring]"))
    const readLabel = (name: string) => {
      const group = pick<SVGGElement>(badgeRoot, `[data-label="${name}"]`)
      return {
        group,
        num: pick<SVGTextElement>(group, "[data-num]"),
        rule: pick<SVGLineElement>(group, "[data-rule]"),
        en: pick<SVGTextElement>(group, "[data-en]"),
        jp: pick<SVGTextElement>(group, "[data-jp]"),
        icon: pick<SVGSVGElement>(group, "[data-icon]"),
      }
    }
    let currentLabel = readLabel("a")
    let spareLabel = readLabel("b")
    let shownIndex = -1
    gsap.set(spareLabel.group, { opacity: 0 })

    const writeLabel = (label: ReturnType<typeof readLabel>, index: number) => {
      label.num.textContent = ""
      label.icon.innerHTML = badgeIcons[index]?.markup(accent) ?? ""
      label.en.textContent = badgeLabelsEn[index]?.toUpperCase() ?? ""
      label.jp.textContent = ""
    }

    const slideStrip = slideElements[1].parentElement as HTMLElement
    const slideWindow = slideStrip.parentElement as HTMLElement
    const safe = { top: 40, height: 0 }
    const faintAlpha = 0.3
    const publishCirclePads = () => {
      const width = window.innerWidth
      const height = window.innerHeight
      const radiusPx = geometry.finalRadius * height
      let padBottom = 0
      let padLeft = 0
      if (width < 768) {
        const circleTop = geometry.finalCircleCenterY * height + radiusPx
        padBottom = Math.max(0, circleTop - 64 + 12)
      } else {
        padLeft = geometry.finalCircleX * width + radiusPx + 24
      }
      const windowHeight = slideWindow.clientHeight
      const bottomInset = Math.max(40, padBottom)
      safe.height = Math.max(0, windowHeight - safe.top - bottomInset)
      slideWindow.style.setProperty("--fx-pad-left", `${padLeft.toFixed(0)}px`)
      slideWindow.style.setProperty("--fx-safe-h", `${safe.height.toFixed(0)}px`)
      const edgeBottom = safe.top + safe.height
      const faint = `rgba(0,0,0,${faintAlpha})`
      const mask = `linear-gradient(to bottom, ${faint} 0, ${faint} ${Math.max(0, safe.top - 40)}px, #000 ${safe.top}px, #000 ${edgeBottom}px, ${faint} ${edgeBottom + 16}px, ${faint} 100%)`
      slideWindow.style.setProperty("mask-image", mask)
      slideWindow.style.setProperty("-webkit-mask-image", mask)
    }

    const layoutBadge = () => {
      publishCirclePads()
      const radius = geometry.finalRadius * window.innerHeight
      badgeAnchor.style.left = `${geometry.finalCircleX * 100}%`
      badgeAnchor.style.top = `${(1 - geometry.finalCircleCenterY) * 100}%`
      badgeClip.setAttribute("r", String(radius * 0.9))
      badgeRings.forEach((ring) => ring.setAttribute("r", String(radius)))
      for (const label of [currentLabel, spareLabel]) {
        label.icon.setAttribute("x", String(-radius * 0.3))
        label.icon.setAttribute("y", String(-radius * 0.5))
        label.icon.setAttribute("width", String(radius * 0.6))
        label.icon.setAttribute("height", String(radius * 0.6))
        label.rule.setAttribute("x1", String(-radius * 0.14))
        label.rule.setAttribute("x2", String(radius * 0.14))
        label.rule.setAttribute("y1", String(radius * 0.2))
        label.rule.setAttribute("y2", String(radius * 0.2))
        label.en.setAttribute("font-size", String(Math.max(9, radius * 0.075)))
        label.en.setAttribute("letter-spacing", String(radius * 0.02))
        label.en.setAttribute("y", String(radius * 0.3))
        label.jp.setAttribute("font-size", String(Math.max(10, radius * 0.088)))
        label.jp.setAttribute("y", String(radius * 0.55))
      }
    }

    let stopIcon = () => {}
    const playIcon = (label: ReturnType<typeof readLabel>, index: number, delay: number) => {
      stopIcon()
      const icon = badgeIcons[index]
      stopIcon = icon ? runIconDraw(label.icon, icon.steps, badgeIconDuration, delay) : () => {}
    }

    // 円の中の番号を、カウントダウンの桁のように縦に送って入れ替える。
    const showBadge = (index: number, iconDelay = 0) => {
      writeLabel(currentLabel, index)
      gsap.killTweensOf([currentLabel.group, spareLabel.group])
      gsap.set(currentLabel.group, { opacity: 1, y: 0 })
      gsap.set(spareLabel.group, { opacity: 0, y: 0 })
      shownIndex = index
      playIcon(currentLabel, index, iconDelay)
    }

    const fireRipples = () => {
      const radius = geometry.finalRadius * window.innerHeight
      badgeRings.forEach((ring, index) => {
        gsap.killTweensOf(ring)
        gsap.fromTo(
          ring,
          { attr: { r: radius * 0.98 }, opacity: 0.55 },
          { attr: { r: radius * (1.3 + index * 0.22) }, opacity: 0, duration: 1.1 + index * 0.25, delay: index * 0.12, ease: "power2.out" },
        )
      })
    }

    const rollBadge = (index: number, direction: 1 | -1) => {
      const shift = geometry.finalRadius * window.innerHeight * 0.5 * direction
      writeLabel(spareLabel, index)
      playIcon(spareLabel, index, 0.2)
      gsap.killTweensOf([currentLabel.group, spareLabel.group])
      gsap.fromTo(spareLabel.group, { y: shift, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: "power3.out" })
      gsap.to(currentLabel.group, { y: -shift, opacity: 0, duration: 0.45, ease: "power2.in" })
      ;[currentLabel, spareLabel] = [spareLabel, currentLabel]
      shownIndex = index
      fireRipples()
    }

    // 遷移が終わった時点の見た目を確定させる(リデュースモーションや中断でもずれが残らない)。
    const snapChrome = (index: number) => {
      gsap.killTweensOf(railState)
      railState.y = tickY(index)
      applyRail()
      railNum.textContent = formatIndex(index)
      setCue(index === 0)
      if (index >= 1) {
        badgeRoot.style.opacity = "1"
        if (shownIndex !== index) showBadge(index)
      } else {
        badgeRoot.style.opacity = "0"
      }
    }


    // ---- SCROLL の合図 / 角の見出しマーク / キャプション ----
    cueRoot.innerHTML = `<div class="fx-cue-label">SCROLL</div>
      <svg width="2" height="56" viewBox="0 0 2 56" style="overflow:visible">
        <line x1="1" x2="1" y1="0" y2="56" stroke="#111" stroke-opacity="0.2" stroke-width="1"/>
        <line class="run" x1="1" x2="1" y1="0" y2="56" stroke="${accent}" stroke-width="1.5"/>
      </svg>`
    const cornerMarkup = (position: string) => `<div class="fx-corner ${position}"><svg viewBox="0 0 18 18" width="18" height="18"><path d="M0.5 17.5V0.5H17.5" fill="none" stroke="#111" stroke-opacity="0.55" stroke-width="1"/></svg></div>`
    frameRoot.innerHTML = ["tl", "tr", "bl", "br"].map(cornerMarkup).join("")
    const corners = Array.from(frameRoot.querySelectorAll<HTMLElement>(".fx-corner"))

    const setCue = (visible: boolean) => {
      gsap.to(cueRoot, { opacity: visible ? 1 : 0, duration: visible ? 0.8 : 0.35, ease: "power2.out", overwrite: true })
    }

    // 遷移の合図: 四隅のマークが外側から収まり、小さなキャプションが浮かんで、余韻を残して消える。
    // 遷移自体は短いので、マークとキャプションは遷移が終わったあとも少し残す。
    const playChrome = (index: number) => {
      captionRoot.textContent = `${formatIndex(index)} — ${badgeLabelsEn[index]?.toUpperCase() ?? ""}  /  ${slideLabelsJa[index] ?? ""}`
      gsap.killTweensOf([captionRoot, ...corners])
      gsap.timeline()
        .fromTo(corners, { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.35, ease: "power3.out", stagger: 0.04 }, 0)
        .to(corners, { opacity: 0, duration: 0.7, ease: "power2.inOut", stagger: 0.04 }, 0.8)
        .fromTo(captionRoot, { opacity: 0, y: 8 }, { opacity: 0.7, y: 0, duration: 0.5, ease: "power3.out" }, 0.1)
        .to(captionRoot, { opacity: 0, y: -4, duration: 0.6, ease: "power2.inOut" }, 1.1)
    }

    layoutBadge()
    if (activeSlideRef.current >= 1) snapChrome(activeSlideRef.current)


    // ---- 映像不良(グリッチ)エンジン ----
    // 形はシェーダー(画面全体への重ね描き + 形の帯ずれ)、文字やロゴは SVG フィルターと CSS で崩す。
    const glitchContainer = slideElements[0].parentElement as HTMLElement | null
    // 本体だけでなく、画面に重なる飾り(章バッジ・レール・SCROLL)も同じように崩す。
    const glitchTargets = [glitchContainer, badgeRoot, railRoot, cueRoot].filter((target): target is HTMLElement => Boolean(target))
    const glitchDefs = document.createElement("div")
    glitchDefs.setAttribute("aria-hidden", "true")
    glitchDefs.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none"
    glitchDefs.innerHTML = glitchFilterMarkup
    document.body.appendChild(glitchDefs)
    const fxNode = (name: string) => glitchDefs.querySelector(`[data-fx="${name}"]`) as SVGElement
    const fxPaper = fxNode("paper")
    const fxTurbulence = fxNode("turbulence")
    const fxDisplace = fxNode("displace")
    const fxOffsetRed = fxNode("offsetRed")
    const fxOffsetBlue = fxNode("offsetBlue")

    let glitchTimer = 0
    let clusterTimer = 0
    let lastGlitchKind: GlitchKind | null = null
    let lastNegativeAt = -Infinity
    let appliedFilter = ""
    let appliedTransform = ""
    let appliedNegative = false
    const glitchCanRun = () => !disposed && !reducedMotion.matches && activeSlideRef.current === glitchConfig.slideIndex

    const pickGlitchKind = (): GlitchKind => {
      const pool = glitchKinds.filter((entry) => entry.kind !== lastGlitchKind && (entry.kind !== "negative" || performance.now() - lastNegativeAt > glitchConfig.negativeCooldown))
      let roll = Math.random() * pool.reduce((sum, entry) => sum + entry.weight, 0)
      for (const entry of pool) {
        roll -= entry.weight
        if (roll <= 0) return entry.kind
      }
      return pool[0].kind
    }

    const startBurst = (kind: GlitchKind, options: { hold?: number } = {}) => {
      const spec = glitchKinds.find((entry) => entry.kind === kind)
      if (!spec) return
      const now = performance.now()
      const hold = options.hold ?? 0
      if (kind === "negative") lastNegativeAt = now
      lastGlitchKind = kind
      bursts.push({
        kind,
        start: now,
        duration: hold > 0 ? hold : lerp(spec.duration[0], spec.duration[1], Math.random()),
        seed: Math.floor(Math.random() * 500),
        strength: 0.7 + Math.random() * 0.3,
        hold: hold > 0,
        cx: lerp(0.15, 0.85, Math.random()),
        cy: lerp(0.2, 0.8, Math.random()),
        hx: lerp(0.08, 0.3, Math.random()),
        hy: lerp(0.04, 0.16, Math.random()),
        trackH: lerp(0.06, 0.14, Math.random()),
        smearX: lerp(0.05, 0.75, Math.random()),
        smearW: lerp(0.08, 0.22, Math.random()),
      })
    }

    // ネガ反転は背景ごと反転させたいので、ページ全体(<html>)に掛ける。ごく短時間・低頻度のみ。
    const setNegative = (on: boolean) => {
      if (on === appliedNegative) return
      document.documentElement.style.filter = on ? "invert(1) hue-rotate(180deg)" : ""
      appliedNegative = on
    }

    const clearGlitchDom = () => {
      setNegative(false)
      if (appliedFilter) glitchTargets.forEach((target) => { target.style.filter = "" })
      if (appliedTransform) glitchTargets.forEach((target) => { target.style.transform = "" })
      appliedFilter = ""
      appliedTransform = ""
    }

    const endGlitches = () => {
      bursts = []
      values.fxBlock = values.fxTrack = values.fxStatic = values.fxSmear = 0
      values.fxInterlace = values.fxSlice = values.fxRgb = 0
      values.fxFreeze = false
      clearGlitchDom()
    }

    // 毎フレーム、動いている発生の強さを合成してシェーダーと DOM に反映する。
    // 強さは 55ms ごとにランダムに跳ね(デジタルの不安定さ)、終盤に向けて静かに消える。
    const glitchTick = () => {
      if (bursts.length === 0) return
      const now = performance.now()
      bursts = bursts.filter((burst) => now - burst.start < burst.duration)
      let block = 0, track = 0, noise = 0, smear = 0, interlace = 0, slice = 0, rgb = 0
      let domSlice = 0, domRgb = 0, shiftX = 0, shiftY = 0
      let negative = false
      let freeze = false
      for (const burst of bursts) {
        const elapsed = now - burst.start
        const progress = elapsed / burst.duration
        const step = Math.floor(elapsed / 55)
        const roll = hash1(step + burst.seed)
        const flicker = burst.hold ? 1 : elapsed < 40 ? 1 : roll > 0.25 ? 0.45 + 0.55 * roll : 0.12
        const fade = burst.hold ? 1 : 1 - smoothstep(0.78, 1, progress)
        const k = flicker * fade * burst.strength
        const jitter = (hash1(step * 3.1 + burst.seed) - 0.5) * 2
        switch (burst.kind) {
          case "rgb":
            rgb = Math.max(rgb, k)
            domRgb = Math.max(domRgb, k * 9)
            break
          case "slice":
            slice = Math.max(slice, k)
            domSlice = Math.max(domSlice, k * 60)
            domRgb = Math.max(domRgb, k * 4)
            break
          case "block":
            block = Math.max(block, k)
            values.fxRegion = [burst.cx, burst.cy, burst.hx, burst.hy]
            break
          case "tracking":
            track = Math.max(track, k)
            values.fxTrackY = lerp(1.1, -0.1, progress)
            values.fxTrackH = burst.trackH
            shiftX += jitter * 5 * k
            break
          case "static":
            noise = Math.max(noise, k)
            break
          case "smear":
            smear = Math.max(smear, k)
            values.fxSmearX = burst.smearX
            values.fxSmearW = burst.smearW
            break
          case "negative":
            negative = true
            break
          case "stutter":
            // 画面が一瞬止まり、ずれた位置に飛ぶ。縁のゆらぎの時間も止める。
            freeze = progress < 0.85
            shiftX += jitter * 14 * k
            shiftY += (hash1(step * 5.3 + burst.seed) - 0.5) * 2 * 8 * k
            break
          case "interlace":
            interlace = Math.max(interlace, burst.hold ? 1 : fade * (0.6 + 0.4 * roll) * burst.strength)
            shiftY += Math.sin(elapsed / 18) * 1.5 * fade
            break
        }
      }
      values.fxBlock = block
      values.fxTrack = track
      values.fxStatic = noise
      values.fxSmear = smear
      values.fxInterlace = interlace
      values.fxSlice = slice
      values.fxRgb = rgb
      values.fxFreeze = freeze
      // シードは小さく保つ(シェーダーの sin() は引数が大きいと精度が落ちて模様が出る)。
      values.fxSeed = (Math.floor(now / 55) + (bursts[0]?.seed ?? 0)) % 29

      const parts: string[] = []
      if (domSlice > 0.5 || domRgb > 0.3) {
        const background = getComputedStyle(document.documentElement).backgroundColor
        fxPaper.setAttribute("flood-color", background && background !== "rgba(0, 0, 0, 0)" ? background : "#ffffff")
        fxTurbulence.setAttribute("seed", String((Math.floor(now / 55) % 1000) + 1))
        fxDisplace.setAttribute("scale", domSlice.toFixed(1))
        fxOffsetRed.setAttribute("dx", (-domRgb).toFixed(1))
        fxOffsetBlue.setAttribute("dx", domRgb.toFixed(1))
        parts.push("url(#fx-dom-glitch)")
      }
      setNegative(negative)
      const filter = parts.join(" ")
      const transform = shiftX || shiftY ? `translate(${shiftX.toFixed(1)}px, ${shiftY.toFixed(1)}px)` : ""
      if (filter !== appliedFilter) glitchTargets.forEach((target) => { target.style.filter = filter })
      if (transform !== appliedTransform) glitchTargets.forEach((target) => { target.style.transform = transform })
      appliedFilter = filter
      appliedTransform = transform
      if (bursts.length === 0) endGlitches()
    }

    const scheduleGlitch = (delay?: number) => {
      window.clearTimeout(glitchTimer)
      if (!glitchCanRun()) return
      glitchTimer = window.setTimeout(fireGlitch, delay ?? lerp(glitchConfig.minDelay, glitchConfig.maxDelay, Math.random()))
    }

    function fireGlitch() {
      if (!glitchCanRun()) return
      if (document.hidden || isTransitioning || introActive || bursts.length > 0) {
        scheduleGlitch(1000)
        return
      }
      startBurst(pickGlitchKind())
      if (Math.random() < glitchConfig.clusterChance) {
        window.clearTimeout(clusterTimer)
        clusterTimer = window.setTimeout(() => {
          if (glitchCanRun() && !isTransitioning) startBurst(pickGlitchKind())
        }, 140 + Math.random() * 200)
      }
      scheduleGlitch()
    }

    // 開発用: コンソールから効果を見られる。
    //   window.dispatchEvent(new CustomEvent("fx:glitch", { detail: { kind: "slice" } }))
    //   detail.hold(ms) を付けると、強さを一定に保ったまま指定時間だけ続く。
    const onGlitchEvent = (event: Event) => {
      if (!glitchCanRun()) return
      const detail = (event as CustomEvent<{ kind?: GlitchKind; hold?: number }>).detail ?? {}
      const kind = glitchKinds.some((entry) => entry.kind === detail.kind) ? (detail.kind as GlitchKind) : pickGlitchKind()
      startBurst(kind, { hold: detail.hold })
    }
    window.addEventListener("fx:glitch", onGlitchEvent)
    gsap.ticker.add(glitchTick)

    // ---- 導入演出(読み込み時) ----
    // ヘッダーとヒーローの要素は SSR の時点から非表示にしてあり(page.tsx)、ここで一斉に・順序立てて見せる。
    const introItems = [...Array.from(slideElements[0].querySelectorAll<HTMLElement>("[data-intro]")), ...Array.from(tickerRoot.querySelectorAll<HTMLElement>("[data-intro]"))]
    const introTargets = (kind: string) => introItems.filter((item) => item.dataset.intro === kind)
    let introTimeline: gsap.core.Timeline | null = null
    let introTimer = 0

    const revealImmediately = () => {
      values.intro = 1
      document.documentElement.setAttribute("data-intro-done", "")
      gsap.set(introItems, { clearProps: "opacity,transform,filter" })
      gsap.set([railRoot, cueRoot], { opacity: 1 })
      introState.played = true
      scheduleGlitch(lerp(2500, 5000, Math.random()))
    }

    const startIntro = () => {
      if (disposed) return
      if (introState.played || reducedMotion.matches) {
        revealImmediately()
        return
      }
      introActive = true
      gsap.set(introItems, { opacity: 0 })
      document.documentElement.setAttribute("data-intro-done", "")
      introTimeline = gsap.timeline({
        onComplete: () => {
          introActive = false
          introState.played = true
          gsap.set(introItems, { clearProps: "opacity,transform,filter" })
          scheduleGlitch(lerp(2500, 5000, Math.random()))
        },
      })
      introTimeline
        .to(values, { intro: 1, duration: 1.5, ease: "expo.out" }, 0)
        .fromTo(introTargets("logo"), { opacity: 0, y: 30, filter: "blur(10px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 1.2, ease: "power3.out" }, 0.2)
        .fromTo(introTargets("date"), { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, ease: "power3.out" }, 0.55)
        .fromTo(introTargets("title"), { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, ease: "power3.out" }, 0.7)
        .fromTo(introTargets("ticker"), { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.9, ease: "power3.out" }, 0.9)
        .fromTo(railRoot, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power2.out" }, 0.9)
        .fromTo(cueRoot, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power2.out" }, 1.3)
        // 主要な動きが落ち着いたら、残りの余韻を待たずに操作を受け付ける。
        .call(() => { introActive = false }, undefined, 1.2)
    }

    // フォントの読み込みを待ってから始める(途中でフォントが差し替わって文字が跳ねるのを防ぐ)。
    const fontsReady: Promise<unknown> = document.fonts?.ready ?? Promise.resolve()
    Promise.race([fontsReady, new Promise<void>((resolve) => { introTimer = window.setTimeout(resolve, 1200) })])
      .then(() => window.requestAnimationFrame(startIntro))

    // 時間 t から形とエフェクトを決める。形は「曲率・頂点の高さ・頂点の横位置」の3つだけで、
    // カテナリー→平ら→上向きの円弧→円は、同じ経路上の通過点として連続してつながる。
    const updateShape = (time: number) => {
      const u = settleEase(time)
      values.progress = u
      values.curvature = geometry.edgeCurvature * Math.sinh(lerp(geometry.curvatureStart, geometry.curvatureEnd, u))
      values.apexY = lerp(geometry.arcStartY, geometry.circleTopY, u)
      values.apexX = lerp(0.5, geometry.finalCircleX, smoothstep(0.25, 1, u))
      values.noiseIntensity = effectCurves.noiseIntensity(u)
      values.noiseConcentration = effectCurves.noiseConcentration(u)
      values.propagation = effectCurves.propagation(u)
      values.distortion = effectCurves.distortion(u)
      values.chromaticAberration = effectCurves.chromaticAberration(u)
      values.glitch = effectCurves.glitch(u)
      // 輪郭の波紋線は、形が大きく動いている間だけ静かに現れて消える。
      values.echo = 0.9 * smoothstep(0.1, 0.32, time) * (1 - smoothstep(0.62, 0.95, time))
      values.echoPhase = u * 3.2
      // 光沢の帯は遷移の間に一度だけ斜めに流れ、最後には強さが 0 に戻る。
      const sheenTravel = smoothstep(0.1, 0.9, time)
      values.sheen = sheenTravel
      values.sheenStrength = Math.sin(Math.PI * sheenTravel)
    }

    const incomingContent = slideElements[1].firstElementChild as HTMLElement | null

    const updateSlides = (time: number) => {
      const swap = sineInOut((time - contentSwapStart) / (contentSwapEnd - contentSwapStart))
      tickerRoot.style.opacity = String(1 - smoothstep(0, 0.18, time))
      slideElements[0].style.opacity = String(1 - swap)
      slideWindow.style.opacity = String(swap)
      const shrink = sineInOut((time - heroShrinkStart) / (1 - heroShrinkStart))
      badgeRoot.style.opacity = String(smoothstep(0.78, 1, time))
      // ピント送り: 出ていくヒーローはわずかに拡大しながらぼけ、入ってくる開催情報は少し沈んだ位置から
      // 静かに焦点が合う。ぼかしは動いている間だけ掛け、止まったら外す(常時の描画負荷を残さない)。
      gsap.set(heroVisual, {
        scale: lerp(1, 1.05, swap) * lerp(1, 0.16, shrink),
        opacity: lerp(1, 0.72, shrink),
        filter: swap > 0.001 && swap < 0.999 ? `blur(${(swap * 6).toFixed(2)}px)` : "none",
        transformOrigin: "12% 22%",
      })
      if (incomingContent) {
        if (swap > 0.001 && swap < 0.999) {
          gsap.set(incomingContent, { y: (1 - swap) * 14, scale: lerp(0.985, 1, swap), transformOrigin: "50% 50%" })
        } else {
          gsap.set(incomingContent, { clearProps: "transform" })
        }
      }
    }

    const resizeCanvas = () => {
      if (!gl || !shaderReady) return
      const dpr = Math.min(window.devicePixelRatio || 1, 1.35)
      const width = Math.max(1, Math.round(window.innerWidth * dpr))
      const height = Math.max(1, Math.round(window.innerHeight * dpr))
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
        gl.viewport(0, 0, width, height)
      }
    }

    // 画面サイズや向きが変わったら、経路の端点(最終の円の大きさ・位置)も計算し直す。
    const onResize = () => {
      geometry = computeGeometry()
      updateShape(clock.t)
      layoutBadge()
      resizeCanvas()
      if (!isTransitioning) {
        measureStrip()
        view.pos = scrollTarget = clampScroll(view.pos)
      }
    }

    const render = (timestamp: number) => {
      if (disposed || !gl || !program || !uniforms) return
      animationFrame = window.requestAnimationFrame(render)
      // 縁のゆらぎの時間。コマ飛びの間だけ止める。
      if (lastTimestamp && !values.fxFreeze) shaderTime += timestamp - lastTimestamp
      lastTimestamp = timestamp
      // 遷移中は画面のリフレッシュレートで描く(30fpsだと動きがコマ落ちして途切れて見える)。
      // 待機中とグリッチ中は30fps(グリッチのちらつきは55msごとに変わるので十分)。
      if (!isTransitioning && timestamp - lastFrame < 32) return
      lastFrame = timestamp
      resizeCanvas()
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(program)
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height)
      gl.uniform1f(uniforms.time, reducedMotion.matches ? 0 : shaderTime * 0.001)
      gl.uniform1f(uniforms.progress, values.progress)
      gl.uniform2f(uniforms.apex, values.apexX, values.apexY - (1 - values.intro) * 0.34)
      gl.uniform1f(uniforms.curvature, values.curvature)
      gl.uniform1f(uniforms.noiseIntensity, values.noiseIntensity)
      gl.uniform1f(uniforms.noiseConcentration, values.noiseConcentration)
      gl.uniform1f(uniforms.propagation, values.propagation)
      gl.uniform1f(uniforms.distortion, values.distortion)
      gl.uniform1f(uniforms.chromaticAberration, values.chromaticAberration)
      gl.uniform1f(uniforms.glitch, values.glitch)
      gl.uniform1f(uniforms.echo, values.echo)
      gl.uniform1f(uniforms.echoPhase, values.echoPhase)
      gl.uniform1f(uniforms.sheen, values.sheen)
      gl.uniform1f(uniforms.sheenStrength, values.sheenStrength)
      gl.uniform4f(uniforms.fxA, values.fxBlock, values.fxTrack, values.fxStatic, values.fxSmear)
      gl.uniform4f(uniforms.fxB, values.fxInterlace, values.fxSlice, values.fxRgb, values.fxSeed)
      gl.uniform4f(uniforms.fxC, values.fxRegion[0], values.fxRegion[1], values.fxRegion[2], values.fxRegion[3])
      gl.uniform4f(uniforms.fxD, values.fxTrackY, values.fxTrackH, values.fxSmearX, values.fxSmearW)
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    updateShape(0)
    if (shaderReady) {
      resizeCanvas()
      animationFrame = window.requestAnimationFrame(render)
    }

    const finishTransition = (index: number) => {
      activeSlideRef.current = index
      onActiveSlideChange(index)
      slideWindow.style.opacity = index >= 1 ? "1" : "0"
      tickerRoot.style.opacity = index === 0 ? "1" : "0"
      snapChrome(index)
      isTransitioning = false
      // 対象のスライドに着いたときだけ次のグリッチを予約する。それ以外では予約を取り消す。
      if (index === glitchConfig.slideIndex) scheduleGlitch()
      else window.clearTimeout(glitchTimer)
      wheelDelta = 0
      gestureLocked = true
      bindScroller(index)
      cooldownUntil = Date.now() + 220
    }

    // 終端では必ず最終値に揃えてから完了させる(途中フレームの丸め誤差を残さない)。
    const settleFirstTransition = (time: number) => {
      clock.t = time
      updateShape(time)
      updateSlides(time)
      finishTransition(firstTransitionTarget)
    }

    const firstTimeline = gsap.timeline({
      paused: true,
      onComplete: () => settleFirstTransition(1),
      onReverseComplete: () => settleFirstTransition(0),
    })
    firstTimeline.to(clock, {
      t: 1,
      duration: transitionDuration,
      ease: "none",
      onUpdate: () => {
        updateShape(clock.t)
        updateSlides(clock.t)
      },
    }, 0)
    // 円が定位置に着く少し手前で波紋を出し、収束の瞬間をやわらかく受け止める。
    firstTimeline.call(() => {
      if (firstTransitionTarget === 1) fireRipples()
    }, undefined, transitionDuration * 0.84)

    // ---- 開催情報〜フッターのスクロール(独自実装) ----
    // 帯(slideStrip)全体を縦に動かす。位置 view.pos は帯の上端からの距離で、フォーカス中のスライドの
    // 範囲 [rangeLo, rangeHi] の中だけ動かせる。ホイールは目標位置へ滑らかに追従し、タッチは指に追従して
    // 離したあとに慣性で流れる。範囲の端を越えてさらに引くと、帯ごと(前後のスライドも)その方向へ少し
    // 引っ張られ(ゴムひも)、離すと端へ戻る。端を越えた量が閾値に達したら前/次のスライドへ送る。
    // 内容が収まる(範囲が0の)スライドは引っ張らず、軽いスクロールでそのまま送る。
    const overscrollThreshold = 140 // ホイール: 範囲のあるスライドの端で送るのに要る量(px)
    const touchOverscrollThreshold = 100
    const shortThreshold = 56 // 範囲のないスライド
    const maxPull = 36 // 引っ張られて見える最大量(px)
    const tops: number[] = []
    const heights: number[] = []
    const view = { pos: 0 }
    let scrollTarget = 0
    let scrollVel = 0 // px/ms(慣性)
    let scrollMode: "idle" | "wheel" | "drag" | "inertia" | "flip" = "idle"
    let pull = 0
    let overscrollLimit = shortThreshold
    let lastOverscrollAt = 0
    let touching = false
    let touchLastY = 0
    let touchSamples: Array<{ t: number; p: number }> = []
    let lastWheelAt = 0
    let gestureLocked = false // 送った直後の勢い(慣性)を無視する。操作が一度途切れると解ける。
    let lastApplied = Number.NaN

    const measureStrip = () => {
      for (let i = 1; i < slideElements.length; i++) {
        tops[i] = slideElements[i].offsetTop
        heights[i] = slideElements[i].offsetHeight
      }
    }
    const focusIndex = () => Math.max(1, activeSlideRef.current)
    const rangeLo = () => tops[focusIndex()] ?? 0
    // ヒーロー表示中(0)は動かさない。
    const rangeMax = () => (activeSlideRef.current >= 1 ? Math.max(0, (heights[focusIndex()] ?? 0) - safe.height) : 0)
    const rangeHi = () => rangeLo() + rangeMax()
    const clampScroll = (value: number) => Math.min(rangeHi(), Math.max(rangeLo(), value))
    const endOf = (index: number) => (tops[index] ?? 0) + Math.max(0, (heights[index] ?? 0) - safe.height)

    const applyView = () => {
      const y = safe.top - view.pos + pull
      if (y === lastApplied) return
      lastApplied = y
      slideStrip.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`
    }

    const bindScroller = (index: number) => {
      measureStrip()
      view.pos = scrollTarget = index >= 1 ? clampScroll(view.pos) : tops[1] ?? 0
      scrollVel = 0
      scrollMode = "idle"
      pull = 0
      applyView()
    }

    const scrollTick = (_time: number, deltaTime: number) => {
      const dt = Math.min(deltaTime, 50)
      if (scrollMode === "wheel") {
        scrollTarget = clampScroll(scrollTarget)
        view.pos += (scrollTarget - view.pos) * (reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 110))
        if (Math.abs(scrollTarget - view.pos) < 0.3) {
          view.pos = scrollTarget
          scrollMode = "idle"
        }
      } else if (scrollMode === "inertia") {
        view.pos += scrollVel * dt
        scrollVel *= Math.exp(-dt / 320)
        if (view.pos <= rangeLo() || view.pos >= rangeHi()) {
          view.pos = clampScroll(view.pos)
          scrollVel = 0
        }
        if (Math.abs(scrollVel) < 0.02) scrollMode = "idle"
        scrollTarget = view.pos
      }
      // 端を越えた分は、操作が止まったら(指を離したら)なめらかに端へ戻す。
      if (wheelDelta !== 0 && !touching && performance.now() - lastOverscrollAt > 90) {
        wheelDelta *= Math.exp(-dt / 120)
        if (Math.abs(wheelDelta) < 0.5) wheelDelta = 0
      }
      const pullTarget = reducedMotion.matches || rangeMax() <= 1 ? 0 : -Math.sign(wheelDelta) * Math.min(1, Math.abs(wheelDelta) / overscrollLimit) * maxPull
      pull += (pullTarget - pull) * (1 - Math.exp(-dt / 50))
      if (Math.abs(pull) < 0.05 && pullTarget === 0) pull = 0
      applyView()
    }
    gsap.ticker.add(scrollTick)
    // 内容の高さが変わったとき(フォント・地図の読み込みなど)に位置の範囲を取り直す。
    const stripObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      measureStrip()
      if (scrollMode !== "flip") view.pos = scrollTarget = activeSlideRef.current >= 1 ? clampScroll(view.pos) : tops[1] ?? 0
    })
    slideElements.slice(1).forEach((slide) => stripObserver?.observe(slide))

    const beginTransition = (direction: 1 | -1) => {
      if (isTransitioning || introActive || Date.now() < cooldownUntil) return
      const currentIndex = activeSlideRef.current
      const nextIndex = currentIndex + direction
      if (nextIndex < 0 || nextIndex >= slideElements.length) return

      isTransitioning = true
      wheelDelta = 0
      scrollMode = "idle"
      endGlitches()
      gsap.killTweensOf(view)
      measureStrip()

      if (reducedMotion.matches) {
        if (currentIndex === 0) gsap.set(slideElements[0], { clearProps: "opacity,transform" })
        if (nextIndex === 0) slideWindow.style.opacity = "0"
        finishTransition(nextIndex)
        return
      }

      if (currentIndex === 0 && nextIndex === 1) {
        firstTransitionTarget = 1
        showBadge(1)
        moveRail(1, transitionDuration)
        playChrome(1)
        setCue(false)
        showBadge(1, transitionDuration * 0.75)
        firstTimeline.play(0)
        return
      }

      if (currentIndex === 1 && nextIndex === 0) {
        firstTransitionTarget = 0
        moveRail(0, transitionDuration)
        playChrome(0)
        firstTimeline.reverse()
        return
      }

      // 次へ進むときは次のスライドの先頭へ、前へ戻るときは前のスライドの末尾へ、帯ごと1画面分スクロールする。
      moveRail(nextIndex, 0.62)
      rollBadge(nextIndex, direction)
      playChrome(nextIndex)
      scrollMode = "flip"
      gsap.to(view, {
        pos: direction > 0 ? tops[nextIndex] : endOf(nextIndex),
        duration: 0.7,
        ease: "power3.inOut",
        onComplete: () => finishTransition(nextIndex),
      })
    }

    const isInsideHeader = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("header"))

    const onWheel = (event: WheelEvent) => {
      if (isInsideHeader(event.target) || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      event.preventDefault()
      const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerHeight : 1
      const delta = event.deltaY * multiplier
      const direction = Math.sign(delta)
      // 150ms 以上あいたら新しい操作。送った直後の慣性はここまで無視する。
      const now = performance.now()
      if (now - lastWheelAt > 150) gestureLocked = false
      lastWheelAt = now
      if (isTransitioning || introActive || Date.now() < cooldownUntil || gestureLocked) return
      const scrollable = rangeMax() > 1
      overscrollLimit = scrollable ? overscrollThreshold : shortThreshold
      let move = delta
      // 端を越えて引っ張っている最中の逆向きの操作は、先に引っ張りを戻す(内側へは飛ばない)。
      if (wheelDelta !== 0 && Math.sign(wheelDelta) !== direction) {
        const after = wheelDelta + move
        lastOverscrollAt = now
        if (Math.sign(after) === Math.sign(wheelDelta)) {
          wheelDelta = after
          return
        }
        wheelDelta = 0
        move = after
      }
      // 端に着くまでは帯を動かし、端を越えた分だけを引っ張りとして数える。
      if (scrollable && wheelDelta === 0 && move !== 0) {
        const next = scrollTarget + move
        scrollTarget = clampScroll(next)
        scrollMode = "wheel"
        move = next - scrollTarget
        if (move === 0) return
      }
      wheelDelta += move
      lastOverscrollAt = now
      if (Math.abs(wheelDelta) >= overscrollLimit) beginTransition(Math.sign(wheelDelta) as 1 | -1)
    }

    const onTouchStart = (event: TouchEvent) => {
      if (isInsideHeader(event.target)) return
      const touch = event.touches[0]
      touchStartX = touch.clientX
      touchStartY = touch.clientY
      touchLastY = touch.clientY
      touchConsumed = false
      touching = true
      // 慣性で流れている最中に触れたら止める。
      if (scrollMode === "inertia") scrollMode = "idle"
      scrollTarget = view.pos
      touchSamples = [{ t: performance.now(), p: view.pos }]
    }

    const onTouchMove = (event: TouchEvent) => {
      if (isInsideHeader(event.target)) return
      const touch = event.touches[0]
      const deltaX = touchStartX - touch.clientX
      const deltaY = touchStartY - touch.clientY
      if (Math.abs(deltaX) > Math.abs(deltaY) * 1.15) return
      event.preventDefault()
      const stepY = touchLastY - touch.clientY
      touchLastY = touch.clientY
      if (isTransitioning || introActive || Date.now() < cooldownUntil) return
      scrollMode = "drag"
      const scrollable = rangeMax() > 1
      let move = stepY
      // 端を越えて引っ張っている最中は、指を戻した分だけ先に引っ張りを戻す。
      if (wheelDelta !== 0) {
        const after = wheelDelta + move
        if (Math.sign(after) === Math.sign(wheelDelta)) {
          wheelDelta = after
          move = 0
        } else {
          // 端まで戻しきった。残りはふつうのスクロールになる。
          wheelDelta = 0
          move = after
        }
      }
      if (move !== 0) {
        const next = view.pos + move
        const clamped = clampScroll(next)
        view.pos = scrollTarget = clamped
        if (next !== clamped) wheelDelta += next - clamped
      }
      const now = performance.now()
      lastOverscrollAt = now
      overscrollLimit = scrollable ? touchOverscrollThreshold : shortThreshold
      touchSamples.push({ t: now, p: view.pos })
      touchSamples = touchSamples.filter((sample) => now - sample.t < 120)
      const direction = Math.sign(wheelDelta)
      if (!touchConsumed && direction !== 0 && Math.abs(wheelDelta) >= overscrollLimit) {
        touchConsumed = true
        beginTransition(direction as 1 | -1)
      }
    }

    const onTouchEnd = () => {
      touching = false
      touchConsumed = false
      lastOverscrollAt = performance.now()
      if (scrollMode !== "drag") return
      // 離す直前の速さで、そのまま流れる(慣性)。止まってから離したときは流さない。
      const now = performance.now()
      const first = touchSamples[0]
      const last = touchSamples[touchSamples.length - 1]
      const span = first && last ? last.t - first.t : 0
      const velocity = span > 8 && now - last.t < 80 ? (last.p - first.p) / span : 0
      if (wheelDelta === 0 && Math.abs(velocity) > 0.05 && rangeMax() > 1) {
        scrollVel = Math.max(-3, Math.min(3, velocity))
        scrollMode = "inertia"
      } else {
        scrollMode = "idle"
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && target.closest("a,button,input,textarea,select,[contenteditable='true']")) return
      const direction = ["ArrowDown", "PageDown", " "].includes(event.key) ? 1 : ["ArrowUp", "PageUp"].includes(event.key) ? -1 : 0
      if (!direction) return
      event.preventDefault()
      if (isTransitioning || introActive) return
      if (rangeMax() > 1 && (direction > 0 ? scrollTarget < rangeHi() - 0.5 : scrollTarget > rangeLo() + 0.5)) {
        const amount = event.key.startsWith("Arrow") ? 80 : safe.height * 0.85
        scrollTarget = clampScroll(scrollTarget + direction * amount)
        scrollMode = "wheel"
        return
      }
      beginTransition(direction as 1 | -1)
    }

    bindScroller(activeSlideRef.current)
    window.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("touchstart", onTouchStart, { passive: true })
    window.addEventListener("touchmove", onTouchMove, { passive: false })
    window.addEventListener("touchend", onTouchEnd, { passive: true })
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("resize", onResize, { passive: true })

    return () => {
      disposed = true
      window.cancelAnimationFrame(animationFrame)
      window.removeEventListener("wheel", onWheel)
      window.removeEventListener("touchstart", onTouchStart)
      window.removeEventListener("touchmove", onTouchMove)
      window.removeEventListener("touchend", onTouchEnd)
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("resize", onResize)
      window.clearTimeout(introTimer)
      window.clearTimeout(glitchTimer)
      window.clearTimeout(clusterTimer)
      window.removeEventListener("fx:glitch", onGlitchEvent)
      gsap.ticker.remove(glitchTick)
      gsap.ticker.remove(scrollTick)
      stripObserver?.disconnect()
      slideStrip.style.transform = ""
      endGlitches()
      stopIcon()
      glitchDefs.remove()
      introTimeline?.kill()
      firstTimeline.kill()
      gsap.killTweensOf([...slideElements, values, clock, heroVisual, railState, railRoot, cueRoot, captionRoot, ...corners, ...introItems, ...Array.from(badgeRoot.querySelectorAll("*"))])
      document.documentElement.removeAttribute("data-intro-done")
      railRoot.innerHTML = ""
      badgeRoot.innerHTML = ""
      cueRoot.innerHTML = ""
      frameRoot.innerHTML = ""
      captionRoot.textContent = ""
      if (gl && buffer) gl.deleteBuffer(buffer)
      if (gl && program) gl.deleteProgram(program)
      if (gl && vertexShader) gl.deleteShader(vertexShader)
      if (gl && fragmentShader) gl.deleteShader(fragmentShader)
      slideWindow.style.removeProperty("--fx-pad-bottom")
      slideWindow.style.removeProperty("--fx-pad-left")
      slideWindow.style.removeProperty("--fx-safe-h")
      slideWindow.style.removeProperty("mask-image")
      slideWindow.style.removeProperty("-webkit-mask-image")
      document.documentElement.style.overflow = previousHtmlOverflow
      document.body.style.overflow = previousBodyOverflow
    }
  }, [heroVisualRef, onActiveSlideChange, slidesRef, tickerRef])

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" className="cinematic-transition-canvas" />
      <div ref={railRef} aria-hidden="true" className="fx-rail" style={{ opacity: 0 }} />
      <div ref={badgeRef} aria-hidden="true" className="fx-badge" style={{ opacity: 0 }} />
      <div ref={cueRef} aria-hidden="true" className="fx-cue" style={{ opacity: 0 }} />
      <div ref={frameRef} aria-hidden="true" className="fx-frame" />
      <div ref={captionRef} aria-hidden="true" className="fx-caption" />
    </>
  )
}