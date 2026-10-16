"use client";

import { animate, useMotionValue } from "motion/react";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import {
  type ArcGeometry,
  annularPath,
  arcLabel,
  type ExposureArc,
  type ExposureNode,
  interpolateArc,
  relatedNode,
} from "./exposure-geometry";

type PaintedArc = {
  node: ExposureNode;
  from: ArcGeometry;
  to: ArcGeometry;
  current: ArcGeometry;
  group: SVGGElement;
  path: SVGPathElement;
  labelPath: SVGPathElement;
  text: SVGTextElement;
  textWidth: number;
  retired: boolean;
};

/** One interruptible spring paints every angle/radius, without React renders per frame.
 * The SVG layer owns these children; React owns the controls and equivalent data table. */
export function useExposureDrawing(
  layer: RefObject<SVGGElement | null>,
  arcs: ExposureArc[],
  active: ExposureNode | undefined,
  reduced: boolean,
  id: string,
) {
  const entries = useRef(new Map<string, PaintedArc>());
  const progress = useMotionValue(1);
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const paint = (value: number) => {
      for (const entry of entries.current.values()) {
        const g = interpolateArc(entry.from, entry.to, value);
        entry.current = g;
        entry.path.setAttribute("d", annularPath(g));
        entry.path.style.opacity = String(g.opacity);
        const label = arcLabel(g, entry.textWidth);
        entry.labelPath.setAttribute("d", label.path);
        entry.text.style.opacity = String(label.visible ? g.opacity : 0);
      }
    };
    return progress.on("change", paint);
  }, [progress]);

  useLayoutEffect(() => {
    const root = layer.current;
    if (!root) return;
    const svg = <K extends keyof SVGElementTagNameMap>(tag: K) =>
      document.createElementNS("http://www.w3.org/2000/svg", tag);
    const remaining = new Set(entries.current.keys());
    for (const { node, geometry } of arcs) {
      remaining.delete(node.id);
      let entry = entries.current.get(node.id);
      if (!entry) {
        const group = svg("g");
        const path = svg("path");
        const labelPath = svg("path");
        const text = svg("text");
        const textPath = svg("textPath");
        group.dataset.exposureNode = node.id;
        group.dataset.side = node.side ?? "pair";
        labelPath.id = `${id}-${node.id.replaceAll("/", "-")}`;
        labelPath.setAttribute("fill", "none");
        labelPath.setAttribute("stroke", "none");
        labelPath.setAttribute("d", arcLabel(geometry, 0).path);
        textPath.setAttribute("href", `#${labelPath.id}`);
        textPath.setAttribute("startOffset", "50%");
        textPath.textContent = node.label;
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("dominant-baseline", "central");
        // Measure plain text before attaching it to a potentially zero-length side.
        text.textContent = node.label;
        group.append(path, labelPath, text);
        root.append(group);
        const textWidth = text.getComputedTextLength();
        text.replaceChildren(textPath);
        const from = initialized.current
          ? { ...geometry, end: geometry.start, outer: geometry.inner, opacity: 0 }
          : geometry;
        entry = {
          node,
          from,
          to: geometry,
          current: from,
          group,
          path,
          labelPath,
          text,
          textWidth,
          retired: false,
        };
        entries.current.set(node.id, entry);
      }
      entry.node = node;
      entry.from = entry.current;
      entry.to = geometry;
      entry.retired = false;
      entry.path.setAttribute("fill", node.color);
      entry.group.dataset.visible = String(geometry.opacity > 0 && geometry.end > geometry.start);
    }
    for (const key of remaining) {
      const entry = entries.current.get(key)!;
      entry.from = entry.current;
      entry.to = {
        ...entry.current,
        end: entry.current.start,
        outer: entry.current.inner,
        opacity: 0,
      };
      entry.retired = true;
      entry.group.dataset.visible = "false";
    }
    const finish = () => {
      for (const [key, entry] of entries.current) {
        if (!entry.retired) continue;
        entry.group.remove();
        entries.current.delete(key);
      }
    };
    progress.set(0);
    if (reduced || !initialized.current) {
      progress.set(1);
      finish();
    }
    initialized.current = true;
    if (reduced || progress.get() === 1) return;
    const animation = animate(progress, 1, { ...motionTokens.spring.smooth, onComplete: finish });
    return () => animation.stop();
  }, [arcs, id, layer, progress, reduced]);

  useLayoutEffect(() => {
    for (const entry of entries.current.values()) {
      entry.group.style.opacity = relatedNode(entry.node, active) ? "1" : "0.28";
    }
  }, [active, arcs]);

  useLayoutEffect(
    () => () => {
      for (const entry of entries.current.values()) entry.group.remove();
      entries.current.clear();
      initialized.current = false;
    },
    [],
  );

  return entries;
}
