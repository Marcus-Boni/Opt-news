// Lucide geometry and gestures adapted from the Animate UI registry (see NOTICE).
// Only the moving strokes subscribe to the parent control. Outside a trigger the same glyph stays static.
import { AnimateIcon, useAnimateIconContext } from "@animate-ui/react/icons";
import { motion, type Variants } from "motion/react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function IconMotion({ children, tap = false }: { children: ReactElement; tap?: boolean }) {
  return (
    <AnimateIcon asChild animateOnHover={!tap} animateOnTap={tap} completeOnStop={tap}>
      {children}
    </AnimateIcon>
  );
}

export function MotionButton(props: ComponentProps<typeof Button>) {
  return (
    <IconMotion>
      <Button {...props} />
    </IconMotion>
  );
}

type GlyphProps = { className?: string; "data-icon"?: "inline-start" | "inline-end" };

function Glyph({ children, ...props }: GlyphProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

function useStroke() {
  const { controls } = useAnimateIconContext();
  return {
    initial: "initial",
    animate: controls,
    transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
  } as const;
}

const write = { initial: { pathLength: 1 }, animate: { pathLength: [0.12, 1] } } satisfies Variants;

export function House(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <motion.path
        d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"
        style={{ originX: 0 }}
        {...stroke}
        variants={{ initial: { scaleX: 1 }, animate: { scaleX: [1, 0.3, 1] } }}
      />
    </Glyph>
  );
}

export function Radar(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="5.5" />
      <circle cx="12" cy="12" r="1" />
      <motion.path
        d="M12 12 19 5"
        style={{ transformOrigin: "12px 12px", transformBox: "view-box" }}
        {...stroke}
        variants={{ initial: { rotate: 0 }, animate: { rotate: 110 } }}
      />
    </Glyph>
  );
}

export function Compass(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <motion.path
        d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"
        {...stroke}
        variants={{ initial: { rotate: 0 }, animate: { rotate: 66 } }}
      />
    </Glyph>
  );
}

export function Search(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <motion.g {...stroke} variants={{ initial: { x: 0, y: 0 }, animate: { x: [0, -2, 1, 0], y: [0, 1, -1, 0] } }}>
        <circle cx="11" cy="11" r="7.5" />
        <path d="m16.4 16.4 4.6 4.6" />
      </motion.g>
    </Glyph>
  );
}

export function MessageSquareText(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <motion.path d="M7 8h6 M7 12h10" {...stroke} variants={write} />
    </Glyph>
  );
}

export function CalendarDays(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M8 2v3 M16 2v3 M3 9h18" />
      {[8, 12, 16].map((x, i) => (
        <motion.path
          key={x}
          d={`M${x} 13h.01 M${x} 17h.01`}
          {...stroke}
          variants={{
            initial: { opacity: 1 },
            animate: { opacity: [0.15, 1], transition: { duration: 0.16, delay: i * 0.06 } },
          }}
        />
      ))}
    </Glyph>
  );
}

export function BookOpen(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <path d="M12 5v16 M12 5A5 5 0 0 0 8 3H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4a5 5 0 0 1 4 2 5 5 0 0 1 4-2h4a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-4a5 5 0 0 0-4 2" />
      <motion.path
        d="M6 8h2 M6 12h2 M16 8h2 M16 12h2"
        {...stroke}
        variants={{ initial: { opacity: 0, pathLength: 0 }, animate: { opacity: 1, pathLength: 1 } }}
      />
    </Glyph>
  );
}

export function ClipboardCheck(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <motion.path d="m9 14 2 2 4-4" {...stroke} variants={write} />
    </Glyph>
  );
}

export function SlidersHorizontal(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <path d="M3 5h18 M3 12h18 M3 19h18" />
      <motion.path d="M8 3v4 M8 17v4" {...stroke} variants={{ initial: { x: 0 }, animate: { x: 7 } }} />
      <motion.path d="M16 10v4" {...stroke} variants={{ initial: { x: 0 }, animate: { x: -7 } }} />
    </Glyph>
  );
}

export function Plus(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <motion.path d="M5 12h14 M12 5v14" {...stroke} variants={{ initial: { rotate: 0 }, animate: { rotate: 90 } }} />
    </Glyph>
  );
}

export function ArrowRight(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <motion.path d="M4 12h14 m-7-7 7 7-7 7" {...stroke} variants={{ initial: { x: 0 }, animate: { x: 3 } }} />
    </Glyph>
  );
}

export function GitBranch(props: GlyphProps) {
  const stroke = useStroke();
  return (
    <Glyph {...props}>
      <line x1="6" x2="6" y1="3" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <motion.path d="M18 9a9 9 0 0 1-9 9" {...stroke} variants={write} />
    </Glyph>
  );
}
