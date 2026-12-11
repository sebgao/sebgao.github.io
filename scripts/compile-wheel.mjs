#!/usr/bin/env node
/**
 * AOT compiler for the scroll-wheel cylinder curve.
 * Compiles the nonlinear fade/scale/rotateX curve into piecewise-linear CSS
 * @keyframes so supporting browsers execute it on the compositor thread.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WHEEL_CONFIG = {
  perspectivePx: 900,
  maxRotateDeg: 12,
  deadZone: 0.16,
  fadeExponent: 1.4,
  opacityDrop: 0.72,
  scaleDrop: 0.1,
  // Denser near the 42% / 58% dead-zone knees where distance^1.4 curves most.
  leftStops: [0, 0.07, 0.14, 0.21, 0.27, 0.32, 0.36, 0.39, 0.41, 0.42],
};

function evaluate(t) {
  const position = 1 - 2 * t;
  const distance = Math.max(
    0,
    (Math.abs(position) - WHEEL_CONFIG.deadZone) / (1 - WHEEL_CONFIG.deadZone)
  );
  const fade = distance ** WHEEL_CONFIG.fadeExponent;
  const opacity = 1 - fade * WHEEL_CONFIG.opacityDrop;
  const rotateDeg = -position * WHEEL_CONFIG.maxRotateDeg;
  const scale = 1 - fade * WHEEL_CONFIG.scaleDrop;
  return { opacity, rotateDeg, scale };
}

function compileKeyframes() {
  const rightStops = [...WHEEL_CONFIG.leftStops]
    .reverse()
    .map((x) => Number((1 - x).toFixed(4)));
  const stops = [...WHEEL_CONFIG.leftStops, 0.5, ...rightStops];

  const lines = ["@keyframes wheel-cylinder {"];
  for (const t of stops) {
    const { opacity, rotateDeg, scale } = evaluate(t);
    const pct = Number((t * 100).toFixed(2));
    const deg = Object.is(rotateDeg, -0) || Math.abs(rotateDeg) < 1e-9 ? 0 : rotateDeg;
    lines.push(
      `  ${pct}% { opacity: ${opacity.toFixed(4)}; transform: perspective(${WHEEL_CONFIG.perspectivePx}px) rotateX(${deg.toFixed(3)}deg) scale(${scale.toFixed(5)}); }`
    );
  }
  lines.push("}");
  return lines.join("\n");
}

function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const cssPath = path.join(rootDir, "src", "homepage.css");
  const css = fs.readFileSync(cssPath, "utf8");
  const startMarker = "/* @compiled:wheel-cylinder:start */";
  const endMarker = "/* @compiled:wheel-cylinder:end */";
  const startIdx = css.indexOf(startMarker);
  const endIdx = css.indexOf(endMarker);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing ${startMarker} / ${endMarker} markers in ${cssPath}`);
  }

  const compiled = compileKeyframes();
  const nextCss =
    css.slice(0, startIdx + startMarker.length) +
    "\n" +
    compiled +
    "\n" +
    css.slice(endIdx);

  fs.writeFileSync(cssPath, nextCss, "utf8");
  console.log(`Compiled wheel-cylinder keyframes into ${path.relative(rootDir, cssPath)}`);
}

main();
