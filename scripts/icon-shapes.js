"use strict";
// Icon geometry on a 128x128 canvas. Shared by the SVG writer and the PNG rasterizer,
// so icon.svg and the PNGs can't drift apart. Painted in order (later on top).
module.exports = [
  // Blue tile
  { type: "rect", x: 6, y: 6, w: 116, h: 116, r: 26, fill: "#0038b8" },
  // Parcel body and lid
  { type: "rect", x: 24, y: 46, w: 62, h: 50, r: 6, fill: "#ffffff" },
  { type: "rect", x: 19, y: 32, w: 72, h: 18, r: 5, fill: "#ffffff" },
  // Tape across lid and body
  { type: "rect", x: 49, y: 32, w: 12, h: 64, r: 0, fill: "#9fb6ec" },
  // Lid shadow line
  { type: "rect", x: 24, y: 50, w: 62, h: 3, r: 0, fill: "#c9d6f5" },
  // Green "free" badge with a white ring and check
  { type: "circle", cx: 90, cy: 88, r: 29, fill: "#ffffff" },
  { type: "circle", cx: 90, cy: 88, r: 23, fill: "#0a8f5a" },
  { type: "polyline", points: [[78, 88], [87, 97], [103, 79]], width: 8, stroke: "#ffffff" },
];
