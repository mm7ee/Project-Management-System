import { Component, lazy, useEffect, useState } from "react";
import { BRAND } from "./data/brand";

// Parts of the app that load on demand (the signed-in app, the platform, executive and portal pages) arrive as separate
// files. A download can fail: a dropped connection, or a tab left open across a release whose old files are gone.
// Without this, React shows nothing at all. With it: the download is tried again, the page reloads once to pick up
// the current release, and if that still fails, a message with a Reload button.

// The loading screen's lines, in turn (decoration: the screen itself says "Loading").
const STEPS = ["Getting things ready", "Gathering your projects", "Lining up the board", "Drawing the timelines", "Almost there"];
// The first screen (index.html) was showing: carry on from it rather than building the mark again.
const CONTINUES = typeof document !== "undefined" && !!document.getElementById("sp-boot");

const RELOADED = "pms:reloaded-for-update";

/**
 * React.lazy, with one retry and then one page reload before giving up.
 * @template {import("react").ComponentType<any>} T
 * @param {() => Promise<{ default: T }>} load
 */
export function lazyRetry(load) {
  return lazy(async () => {
    try {
      const m = await load();
      try {
        sessionStorage.removeItem(RELOADED);
      } catch {
        // A nicety only.
      }
      return m;
    } catch (first) {
      await new Promise((r) => setTimeout(r, 800));
      try {
        return await load();
      } catch {
        // Once per tab: reload to fetch the current release's files.
        let reloaded = false;
        try {
          reloaded = sessionStorage.getItem(RELOADED) === "1";
          if (!reloaded) sessionStorage.setItem(RELOADED, "1");
        } catch {
          reloaded = true;
        }
        if (!reloaded) {
          window.location.reload();
          return new Promise(() => {}); // the reload takes over
        }
        throw first;
      }
    }
  });
}

/** While data or a page's code loads: the PMS mark assembling in a turning ring on the Yamurai navy, then, if it takes too long, a way out. */
export function Splash() {
  const [slow, setSlow] = useState(false);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 15000);
    const i = setInterval(() => setStep((n) => (n + 1) % STEPS.length), 1800);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, []);
  return (
    <div className={`sp ${CONTINUES ? "sp-cont" : ""}`} role="status" aria-label="Loading">
      <div className="sp-bg" aria-hidden="true">
        <i className="sp-grid" />
        <i className="sp-bloom a" />
        <i className="sp-bloom b" />
      </div>
      <div className="sp-core" aria-hidden="true">
        <svg className="sp-ring" viewBox="0 0 120 120">
          <defs>
            <linearGradient id="sp-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ff2a33" />
              <stop offset="1" stopColor="#9be0ff" />
            </linearGradient>
          </defs>
          <circle className="sp-track" cx="60" cy="60" r="54" />
          <circle className="sp-arc" cx="60" cy="60" r="54" />
        </svg>
        <svg className="sp-mark" viewBox="0 0 32 32">
          <rect className="p1" x="4" y="4" width="7" height="24" rx="2.5" />
          <rect className="p2" x="13" y="4" width="15" height="7" rx="2.5" />
          <rect className="p3" x="13" y="13" width="10" height="7" rx="2.5" />
          <rect className="p4" x="24.5" y="11" width="3.5" height="9" rx="1.75" />
        </svg>
      </div>
      <p className="sp-word" aria-hidden="true">
        {BRAND.shortName}
      </p>
      <p className="sp-tag" aria-hidden="true">
        Plan it. Track it. <b>Deliver it.</b>
      </p>
      <div className="sp-bar" aria-hidden="true">
        <i />
      </div>
      <p className="sp-status" aria-hidden="true">
        <span key={step}>{STEPS[step]}</span>
      </p>
      {slow && (
        <p className="sp-slow">
          This is taking longer than usual.
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * If a part of the app fails to load or crashes while drawing, says so and offers a reload, instead of a blank page.
 * @extends {Component<{ children: import("react").ReactNode }, { failed: boolean }>}
 */
export class LoadBoundary extends Component {
  /** @param {{ children: import("react").ReactNode }} props */
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  /** @param {unknown} error */
  componentDidCatch(error) {
    console.error("The page couldn't load", error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="splash load-failed" role="alert">
        <span className="splash-pms">{BRAND.shortName}</span>
        <p>The page couldn't finish loading. Check your connection, then reload.</p>
        <button type="button" className="btn btn-navy" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
