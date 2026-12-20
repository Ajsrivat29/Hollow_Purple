"use client";

import { Component, type ReactNode } from "react";

/** A map failure must leave the directory and its directions links usable. */
export class MapErrorBoundary extends Component<{
  onError?: () => void;
  fallback?: ReactNode;
  children: ReactNode;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}
