import { useEffect, useId, useRef, useState } from "react";
import { BRAND } from "../data/brand";

// Pieces shared by the platform page (LandingPage.jsx) and an organisation's sign-in page (Login.jsx): the PMS mark,
// the live product preview, and the small motion helpers. All motion is transform and opacity, stops for reduced
// motion, and none of it is needed to read or use the page.

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced";

/**
 * The PMS mark: a "P" whose bowl is a progress ring. The solid stroke is work done, the faint one what's left, and
 * the dot is where the project is now. Drawn in the text colour (currentColor), so it suits any surface; the dot takes
 * the red. The app icons (scripts/make-icons.mjs, platformIconSvg) draw the same shape on a navy tile.
 * @param {{ small?: boolean }} p
 */
export function LogoMark({ small = false }) {
  // A gap around the dot, cut from the strokes so it reads on any background.
  const gap = `px-mark-gap-${useId().replace(/:/g, "")}`;
  return (
    <svg className={`px-mark ${small ? "px-mark-sm" : ""}`} viewBox="11 9 41 46" aria-hidden="true">
      <mask id={gap} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
        <rect x="0" y="0" width="64" height="64" fill="#fff" />
        <circle cx="44" cy="28.5" r="7.8" fill="#000" />
      </mask>
      <g mask={`url(#${gap})`}>
        <path className="px-mark-ink" d="M18.5 47.5V16.5H32a12 12 0 0 1 12 12" fill="none" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <path className="px-mark-track" d="M44 28.5a12 12 0 0 1-12 12h-4.5" fill="none" strokeWidth="9" strokeLinecap="round" />
      </g>
      <circle className="px-mark-dot" cx="44" cy="28.5" r="5.6" />
    </svg>
  );
}

/**
 * The product, drawn in HTML: a board whose cards move to Done, a progress ring, a small timeline and the team. Tilts
 * with the pointer (not on touch, not with reduced motion). Decoration: the page says the same in words.
 * @param {{ compact?: boolean }} p  compact: the sign-in page's smaller version
 */
export function ProductPreview({ compact = false }) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  useTilt(ref);
  return (
    <div className={`px-preview-wrap ${compact ? "px-preview-compact" : ""}`} aria-hidden="true">
      <div className="px-preview" ref={ref}>
        <div className="px-pv-top">
          <span className="px-pv-dots">
            <i />
            <i />
            <i />
          </span>
          <b>Customer Portal · Sprint 14</b>
          <span className="px-pv-chip">Sprint 14 · 3 days left</span>
        </div>
        <div className="px-pv-body">
          <div className="px-pv-board">
            {["To do", "In progress", "Review", "Done"].map((c, i) => (
              <div className="px-pv-col" key={c}>
                <b>
                  {c} <em>{[3, 2, 1, 4][i]}</em>
                </b>
                {Array.from({ length: [2, 1, 1, 2][i] }, (_, k) => (
                  <span className={`px-pv-card ${i === 3 ? "done" : ""}`} key={k}>
                    <i className={["t-a", "t-b", "t-c"][(i + k) % 3]} />
                    <s />
                    <s className="short" />
                  </span>
                ))}
              </div>
            ))}
            <span className="px-pv-card px-pv-mover">
              <i className="t-b" />
              <s />
              <s className="short" />
            </span>
          </div>
          <div className="px-pv-side">
            <div className="px-pv-ring">
              <svg viewBox="0 0 44 44">
                <circle cx="22" cy="22" r="18" className="track" />
                <circle cx="22" cy="22" r="18" className="fill" />
              </svg>
              <span>
                <b>78%</b>
                <small>on track</small>
              </span>
            </div>
            <div className="px-pv-team">
              {["TM", "KR", "AN", "PD"].map((n, i) => (
                <span key={n} className={`a${i}`}>
                  {n}
                </span>
              ))}
              <em>+3</em>
            </div>
          </div>
          <div className="px-pv-gantt">
            {[
              ["Design", "4%", "30%"],
              ["Build", "26%", "44%"],
              ["UAT", "62%", "22%"],
              ["Go-live", "82%", "12%"],
            ].map(([n, s, w]) => (
              <span key={n}>
                <b>{n}</b>
                <i style={/** @type {any} */ ({ "--s": s, "--w": w })} />
              </span>
            ))}
            <em className="px-pv-today" />
          </div>
        </div>
      </div>
      {!compact && (
        <>
          <span className="px-float px-float-a">
            <i className="ok" /> UAT signed off
          </span>
          <span className="px-float px-float-b">
            <i className="warn" /> 2 tasks due today
          </span>
        </>
      )}
      <span className="sr-only">A preview of {BRAND.shortName}: a project board, its progress and its timeline.</span>
    </div>
  );
}

/**
 * Tilts an element towards the pointer, a few degrees at most. Off for touch and reduced motion.
 * @param {import("react").RefObject<HTMLElement | null>} ref
 */
export function useTilt(ref) {
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let frame = 0;
    const on = (/** @type {PointerEvent} */ e) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - (r.left + r.width / 2)) / window.innerWidth;
        const y = (e.clientY - (r.top + r.height / 2)) / window.innerHeight;
        el.style.setProperty("--rx", `${(-y * 8).toFixed(2)}deg`);
        el.style.setProperty("--ry", `${(x * 10).toFixed(2)}deg`);
      });
    };
    window.addEventListener("pointermove", on, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", on);
    };
  }, [ref]);
}

/**
 * Marks [data-reveal] elements inside `root` as "in" when they scroll into view (once), for their entrance.
 * @param {import("react").RefObject<HTMLElement | null>} root
 */
export function useReveal(root) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll("[data-reveal]")];
    if (reduced() || !("IntersectionObserver" in window)) {
      items.forEach((n) => n.classList.add("in"));
      return;
    }
    el.classList.add("px-js");
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -10% 0px", threshold: 0.12 },
    );
    items.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [root]);
}

/**
 * Counts up to `to` once the element is in view (straight to it with reduced motion).
 * @param {import("react").RefObject<HTMLElement | null>} ref
 * @param {number} to
 * @returns {number}
 */
export function useCountUp(ref, to) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced() || !("IntersectionObserver" in window)) {
      setN(to);
      return;
    }
    let frame = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const start = performance.now();
      const tick = (/** @type {number} */ t) => {
        const k = Math.min(1, (t - start) / 1100);
        setN(Math.round(to * (1 - Math.pow(1 - k, 3))));
        if (k < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ref, to]);
  return n;
}
