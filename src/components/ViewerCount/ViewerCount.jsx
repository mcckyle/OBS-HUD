//Filename: ViewerCount.jsx
//Author: Kyle McColgan
//Date: 2 December 2026
//Description: This file contains the viewer count component for the OBS HUD project.

import { motion, useReducedMotion } from 'motion/react';
import { STANDARD_EASE } from '../../utils/motion.js';
import './ViewerCount.css';

const COUNT_VARIANTS = {
  initial: { opacity: 0.65, y: -2, },
  enter: { opacity: 1, y: 0, transition: { duration: 0.2, ease: STANDARD_EASE, }, },
};

const NUMBER_FORMATTER = new Intl.NumberFormat("en-US");

export default function ViewerCount({ viewerCount })
{
  const reduceMotion = useReducedMotion();
  const available = Number.isFinite(viewerCount);
  const formattedCount = available
    ? NUMBER_FORMATTER.format(viewerCount)
    : '—';

  return (
    <output
      className="hud-viewer-count"
      aria-label={
        available
          ? `${formattedCount} concurrent viewers`
          : 'Concurrent viewers unavailable'
      }
      aria-live="off"
    >
      <motion.span
        key={formattedCount}
        className="hud-viewer-value"
        initial={reduceMotion ? false : 'initial'}
        animate={reduceMotion ? undefined : 'enter'}
        variants={reduceMotion ? undefined : COUNT_VARIANTS}
      >
          {formattedCount}
      </motion.span>
    </output>
  );
}
