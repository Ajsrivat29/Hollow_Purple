"use client";

import { useMap } from "@vis.gl/react-google-maps";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { LatLng } from "@/lib/types";

interface HtmlOverlay extends google.maps.OverlayView {
  setPosition(position: LatLng): void;
  setZIndex(zIndex: number): void;
}

let OverlayClass: (new (container: HTMLElement, position: LatLng) => HtmlOverlay) | null = null;

/** Defined lazily because google.maps only exists after the API loads. */
function getOverlayClass() {
  if (OverlayClass) return OverlayClass;
  class Overlay extends google.maps.OverlayView implements HtmlOverlay {
    private position: google.maps.LatLng;
    constructor(
      private container: HTMLElement,
      position: LatLng,
    ) {
      super();
      this.position = new google.maps.LatLng(position);
    }
    setPosition(position: LatLng) {
      this.position = new google.maps.LatLng(position);
      this.draw();
    }
    setZIndex(zIndex: number) {
      this.container.style.zIndex = String(zIndex);
    }
    onAdd() {
      this.getPanes()?.overlayMouseTarget.appendChild(this.container);
    }
    draw() {
      const point = this.getProjection()?.fromLatLngToDivPixel(this.position);
      if (point) this.container.style.transform = `translate(${point.x}px, ${point.y}px)`;
    }
    onRemove() {
      this.container.remove();
    }
  }
  OverlayClass = Overlay;
  return Overlay;
}

/**
 * Renders arbitrary React content at a map coordinate. Works with inline map
 * styles (unlike Advanced Markers, which require a Map ID).
 * Children should anchor themselves, e.g. `-translate-x-1/2 -translate-y-full`.
 */
export function HtmlMarker({ position, zIndex, children }: { position: LatLng; zIndex: number; children: ReactNode }) {
  const map = useMap();
  const [container] = useState(() => {
    if (typeof document === "undefined") return null;
    const div = document.createElement("div");
    div.style.position = "absolute";
    div.style.left = "0";
    div.style.top = "0";
    return div;
  });
  const overlay = useRef<HtmlOverlay | null>(null);
  const { lat, lng } = position;

  useEffect(() => {
    if (!map || !container) return;
    google.maps.OverlayView.preventMapHitsAndGesturesFrom(container);
    const Overlay = getOverlayClass();
    const instance = new Overlay(container, { lat, lng });
    instance.setMap(map);
    overlay.current = instance;
    return () => {
      instance.setMap(null);
      overlay.current = null;
    };
    // Position updates are handled below without re-creating the overlay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, container]);

  useEffect(() => {
    overlay.current?.setPosition({ lat, lng });
  }, [lat, lng]);

  // Runs after the overlay is (re)created above, so the new instance gets the z-index too.
  useEffect(() => {
    overlay.current?.setZIndex(zIndex);
  }, [map, container, zIndex]);

  return container ? createPortal(children, container) : null;
}
