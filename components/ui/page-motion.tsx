"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

export function PageMotion({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return <motion.div initial={false} animate={reduced ? undefined : { opacity: [0.86, 1], y: [4, 0] }}
    transition={{ duration: 0.19, ease: "easeOut" }} className="page-motion">{children}</motion.div>;
}
