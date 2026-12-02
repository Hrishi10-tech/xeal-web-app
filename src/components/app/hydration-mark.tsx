"use client";

import { useEffect } from "react";

/** Marks <html data-hydrated> once React has attached, so automated tests never act on inert server HTML. */
export function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "1";
  }, []);
  return null;
}
