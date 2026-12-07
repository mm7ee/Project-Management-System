import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BellRing,
  Building2,
  ChartColumnBig,
  ChartGantt,
  ClipboardList,
  DatabaseBackup,
  FileLock2,
  LoaderCircle,
  Moon,
  Orbit,
  Rocket,
  ScrollText,
  ShieldCheck,
  SquareKanban,
  Sun,
  UserCog,
  Users,
  UsersRound,
  Workflow,
} from "lucide-react";
import { BRAND } from "../data/brand";
import { cycleTheme, landingTheme } from "../prefs";
import { version } from "../../package.json";
import { LogoMark, ProductPreview, useCountUp, useReveal } from "./EntryParts";
import "./landing.css";
import "./entry.css";

/**
 * The platform page (State A, docs/branding-plan.md): before anyone has chosen their organisation. It has to say "a
 * project management system" within three seconds, and let people sign in in one step: the organisation code sits in
 * the hero, and every "Sign in" and "Get started" brings it into view. Everything below is about the product itself:
 * no invented figures or client names (the counters are facts about PMS, the "teams" are its real templates).
 *
 * The behaviour is the sign-in page's (Login.jsx): the code field (lower-cased as it's typed), Continue, "Find your
 * organisation", the remembered device note and one generic message for every code that leads nowhere.
 * @param {{
 *   draft: string;
 *   onDraft: (v: string) => void;
 *   onSubmit: (from: DOMRect | null) => void;
 *   checking: boolean;
 *   error: string;
 *   errorKey: number;
 *   notice: string;
 *   children?: import("react").ReactNode;
 * }} props  children: shown instead of the code card (the password-reset screen an emailed link opens)
 */
export default function LandingPage({ draft, onDraft, onSubmit, checking, error, errorKey, notice, children }) {
  const page = useRef(/** @type {HTMLDivElement | null} */ (null));
  const card = useRef(/** @type {HTMLFormElement | null} */ (null));
  const input = useRef(/** @type {HTMLInputElement | null} */ (null));
  const go = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const [findOpen, setFindOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useReveal(page);
  usePaused(page);

  // A refusal: the card shakes once, and the message is announced (role="alert").
  useEffect(() => {
    const el = card.current;
    if (!errorKey || !el) return;
    el.classList.remove("px-shake");
    void el.offsetWidth; // restart the animation
    el.classList.add("px-shake");
  }, [errorKey]);
  // The bar shrinks and frosts once the page scrolls.
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  /** Every "Sign in" and "Get started": the code field, in view and focused. */
  const toSignIn = () => {
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
    setTimeout(() => input.current?.focus({ preventScroll: true }), reducedMotion() ? 0 : 350);
  };
  /** In-page links without touching the address (it carries #/o/<code> and reset links). @param {string} id */
  const to = (id) => (/** @type {import("react").MouseEvent} */ e) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  };

  return (
    <div className="landing px" ref={page}>
      <a className="px-skip" href="#px-main" onClick={to("px-main")}>
        Skip to sign in
      </a>
      <header className={`px-nav ${scrolled ? "px-nav-on" : ""}`}>
        <div className="px-wrap px-nav-in">
          <a className="px-brand" href="#px-main" onClick={to("px-main")} aria-label={`${BRAND.productName}, top of the page`}>
            <LogoMark />
            <span className="px-brand-name">{BRAND.shortName}</span>
          </a>
          <nav className="px-links" aria-label="On this page">
            <a href="#features" onClick={to("features")}>
              Features
            </a>
            <a href="#workflow" onClick={to("workflow")}>
              Workflow
            </a>
            <a href="#teams" onClick={to("teams")}>
              Teams
            </a>
            <a href="#security" onClick={to("security")}>
              Security
            </a>
          </nav>
          <div className="px-nav-act">
            <ThemeToggle />
            <button type="button" className="px-btn px-ghost px-sm" onClick={toSignIn}>
              Sign in
            </button>
            <button type="button" className="px-btn px-solid px-sm px-hide-sm" onClick={toSignIn}>
              Get started
            </button>
          </div>
        </div>
      </header>

      <main id="px-main">
        {/* ---------- Hero ---------- */}
        <section className="px-hero" aria-labelledby="px-h1">
          <div className="px-hero-bg" aria-hidden="true">
            <span className="px-grid" />
            <span className="px-glow px-glow-a" />
            <span className="px-glow px-glow-b" />
            <svg className="px-graph" viewBox="0 0 1200 600" preserveAspectRatio="none">
              <path d="M80 470 C 260 470, 300 330, 460 330 S 700 210, 860 210 S 1060 120, 1160 110" />
              <path d="M120 540 C 320 540, 380 420, 560 420 S 820 360, 980 300" />
              {[
                [80, 470],
                [460, 330],
                [860, 210],
                [1160, 110],
                [560, 420],
                [980, 300],
              ].map(([x, y]) => (
                <circle key={`${x}-${y}`} cx={x} cy={y} r="4" />
              ))}
            </svg>
          </div>
          <div className="px-wrap px-hero-in">
            <div className="px-hero-copy">
              <p className="px-eyebrow">
                <span className="px-live" aria-hidden="true" /> {BRAND.productName}
              </p>
              <h1 id="px-h1" className="px-h1">
                Plan it. Track it. <span className="px-grad">Deliver it.</span>
              </h1>
              <p className="px-lede">Projects, tasks, teams and deadlines in one place: from the first concept note to go-live, with boards, timelines, sign-offs and reports your whole organisation can trust.</p>
              {children ?? (
                <form
                  ref={card}
                  className="px-signin"
                  noValidate
                  aria-label="Sign in to your workspace"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!checking) onSubmit(go.current?.getBoundingClientRect() ?? null);
                  }}
                >
                  <label className="px-signin-label" htmlFor="lp-org-code">
                    Sign in to your workspace
                  </label>
                  <div className="px-signin-row">
                    <span className="px-signin-input">
                      <Building2 size={18} aria-hidden="true" />
                      <input
                        ref={input}
                        id="lp-org-code"
                        autoFocus
                        autoComplete="organization"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={draft}
                        onChange={(e) => onDraft(e.target.value.toLowerCase())}
                        placeholder="Your organisation code"
                        aria-describedby="lp-org-help lp-org-error"
                        aria-invalid={error ? true : undefined}
                      />
                    </span>
                    <button ref={go} type="submit" className={`px-btn px-solid px-go ${checking ? "px-busy" : ""}`} aria-busy={checking}>
                      {checking ? (
                        <>
                          <LoaderCircle size={18} className="px-spin" aria-hidden="true" /> Checking…
                        </>
                      ) : (
                        <>
                          Continue <ArrowRight size={18} className="px-arrow" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </div>
                  <p className="px-signin-help" id="lp-org-help">
                    Your administrator gives you this code, or a sign-in link with it. This device remembers it.{" "}
                    <button type="button" className="px-textlink" aria-expanded={findOpen} aria-controls="lp-find" onClick={() => setFindOpen((v) => !v)}>
                      Find your organisation
                    </button>
                  </p>
                  {findOpen && (
                    <p className="px-signin-find" id="lp-find">
                      Use the sign-in link your administrator sent you: it opens your organisation's page directly. Without it, ask them for your organisation's code. For privacy, organisations aren't listed or searchable here.
                    </p>
                  )}
                  {notice && (
                    <p className="px-msg px-msg-ok" role="status">
                      {notice}
                    </p>
                  )}
                  <p className={error ? "px-msg px-msg-err" : "px-msg-none"} id="lp-org-error" role="alert" aria-live="assertive">
                    {error}
                  </p>
                </form>
              )}
              {!children && (
                <div className="px-hero-ctas">
                  <a className="px-btn px-ghost-dark" href="#workflow" onClick={to("workflow")}>
                    See how it works
                  </a>
                  <span className="px-hero-note">
                    <ShieldCheck size={15} aria-hidden="true" /> Two-step verification and passkeys built in
                  </span>
                </div>
              )}
            </div>
            <ProductPreview />
          </div>
        </section>

        {/* ---------- Facts ---------- */}
        <section className="px-facts" aria-label="PMS at a glance">
          <div className="px-wrap px-facts-in">
            <Fact to={16} label="lifecycle stages, from concept note to close" />
            <Fact to={7} label="roles, each seeing only what it should" />
            <Fact to={4} label="ways to see work: board, list, backlog, timeline" />
            <Fact to={24} suffix="/7" label="alerts on the panel, by email, in chat and Teams" />
          </div>
        </section>

        {/* ---------- Features ---------- */}
        <section className="px-sec" id="features" aria-labelledby="px-f-h">
          <div className="px-wrap">
            <header className="px-sec-head" data-reveal>
              <p className="px-kicker">Features</p>
              <h2 id="px-f-h" className="px-h2">Everything a project needs, nothing it doesn't</h2>
              <p className="px-sub">One system for the plan, the work, the people and the proof.</p>
            </header>
            <div className="px-bento">
              <article className="px-tile px-t-wide" data-reveal>
                <span className="px-tile-ico">
                  <SquareKanban aria-hidden="true" />
                </span>
                <h3>Kanban boards</h3>
                <p>Drag work through your own workflow. WIP limits, swimlanes and quick filters keep everyone honest.</p>
                <div className="px-mini-kb" aria-hidden="true">
                  {["To do", "Doing", "Review", "Done"].map((c, i) => (
                    <span key={c} className="px-mini-col">
                      <b>{c}</b>
                      {Array.from({ length: [3, 2, 1, 2][i] }, (_, k) => (
                        <i key={k} />
                      ))}
                    </span>
                  ))}
                  <i className="px-mini-mover" />
                </div>
              </article>
              <article className="px-tile" data-reveal>
                <span className="px-tile-ico">
                  <ChartGantt aria-hidden="true" />
                </span>
                <h3>Gantt & timelines</h3>
                <p>Dependencies, milestones and a today line, across a project or a whole workspace.</p>
                <div className="px-mini-gantt" aria-hidden="true">
                  <i style={/** @type {any} */ ({ "--s": "4%", "--w": "42%" })} />
                  <i style={/** @type {any} */ ({ "--s": "30%", "--w": "38%" })} />
                  <i style={/** @type {any} */ ({ "--s": "52%", "--w": "40%" })} />
                </div>
              </article>
              <article className="px-tile" data-reveal>
                <span className="px-tile-ico">
                  <ClipboardList aria-hidden="true" />
                </span>
                <h3>Tasks & priorities</h3>
                <p>Epics, stories, tasks and bugs with owners, due dates, story points and a priority everyone agrees on.</p>
                <ul className="px-mini-pri" aria-hidden="true">
                  <li>
                    <b className="hi" /> Highest
                  </li>
                  <li>
                    <b className="md" /> Medium
                  </li>
                  <li>
                    <b className="lo" /> Low
                  </li>
                </ul>
              </article>
              <article className="px-tile" data-reveal>
                <span className="px-tile-ico">
                  <Users aria-hidden="true" />
                </span>
                <h3>Team workload</h3>
                <p>See who's carrying what, and rebalance before anyone is over their limit.</p>
                <div className="px-mini-load" aria-hidden="true">
                  {[58, 84, 36, 102].map((v, i) => (
                    <span key={i}>
                      <i style={/** @type {any} */ ({ "--v": `${Math.min(v, 100)}%` })} className={v > 100 ? "over" : ""} />
                    </span>
                  ))}
                </div>
              </article>
              <article className="px-tile" data-reveal>
                <span className="px-tile-ico">
                  <BellRing aria-hidden="true" />
                </span>
                <h3>Notifications & deadlines</h3>
                <p>Critical, overdue and on-hold projects reach their team on the panel, by email, in chat and in Teams.</p>
                <div className="px-mini-bell" aria-hidden="true">
                  <span>
                    <i className="r" /> Overdue · 2 days
                  </span>
                  <span>
                    <i className="a" /> Due tomorrow
                  </span>
                </div>
              </article>
              <article className="px-tile px-t-full" data-reveal>
                <span className="px-tile-ico">
                  <ChartColumnBig aria-hidden="true" />
                </span>
                <h3>Reports & analytics</h3>
                <p>Portfolio health, burn-ups and throughput, and an Excel workbook that writes its own insights.</p>
                <div className="px-mini-chart" aria-hidden="true">
                  {[38, 52, 44, 66, 58, 74, 70, 88].map((h, i) => (
                    <i key={i} style={/** @type {any} */ ({ "--h": `${h}%`, "--d": `${i * 70}ms` })} />
                  ))}
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* ---------- Workflow ---------- */}
        <section className="px-sec px-sec-dark" id="workflow" aria-labelledby="px-w-h">
          <div className="px-wrap">
            <header className="px-sec-head" data-reveal>
              <p className="px-kicker">Workflow</p>
              <h2 id="px-w-h" className="px-h2">From idea to delivered, in four moves</h2>
              <p className="px-sub">The same path for every project, so nothing falls between the cracks.</p>
            </header>
            <ol className="px-flow" data-reveal>
              {[
                [Rocket, "Create the project", "A concept note, signatories and a lifecycle with targets for every stage."],
                [Workflow, "Assign the work", "Break it into tasks, set owners and dates, and plan sprints."],
                [ChartGantt, "Track progress", "Measured from the work itself and judged against the due date."],
                [ScrollText, "Deliver & report", "Sign-offs, release notes and a report the board can read."],
              ].map(([Icon, title, text], i) => (
                <li key={/** @type {string} */ (title)} style={/** @type {any} */ ({ "--i": i })}>
                  <span className="px-flow-dot">
                    {(() => {
                      const I = /** @type {typeof Rocket} */ (Icon);
                      return <I aria-hidden="true" />;
                    })()}
                  </span>
                  <span className="px-flow-n">0{i + 1}</span>
                  <h3>{/** @type {string} */ (title)}</h3>
                  <p>{/** @type {string} */ (text)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------- Teams and roles ---------- */}
        <section className="px-sec" id="teams" aria-labelledby="px-t-h">
          <div className="px-wrap">
            <header className="px-sec-head" data-reveal>
              <p className="px-kicker">Teams</p>
              <h2 id="px-t-h" className="px-h2">Built for every team, with a place for every role</h2>
              <p className="px-sub">Start a workspace from a template, then give each person exactly the access they need.</p>
            </header>
            <ul className="px-templates" aria-label="Workspace templates" data-reveal>
              {["Software development", "Marketing", "HR", "Projects (general)", "Service desk"].map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <div className="px-roles">
              {[
                [UserCog, "Administrator", ["Sets up workspaces, roles and policies", "Controls sign-in, two-step and passwords", "Reads the full audit trail"]],
                [ClipboardList, "Project manager", ["Plans projects, sprints and lifecycles", "Assigns and rebalances the team", "Signs off stages and reports upward"]],
                [UsersRound, "Team member", ["Sees their work in one list", "Updates progress in a click", "Gets told only what needs them"]],
              ].map(([Icon, role, can]) => (
                <article className="px-role" key={/** @type {string} */ (role)} data-reveal>
                  <span className="px-tile-ico">
                    {(() => {
                      const I = /** @type {typeof Rocket} */ (Icon);
                      return <I aria-hidden="true" />;
                    })()}
                  </span>
                  <h3>{/** @type {string} */ (role)}</h3>
                  <ul>
                    {/** @type {string[]} */ (can).map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Security ---------- */}
        <section className="px-security" id="security" aria-labelledby="px-s-h">
          <div className="px-wrap px-security-in" data-reveal>
            <div>
              <p className="px-kicker">Security</p>
              <h2 id="px-s-h" className="px-h2">Your organisation's work stays your organisation's</h2>
            </div>
            <ul className="px-sec-list">
              <li>
                <UserCog aria-hidden="true" /> <b>Role-based access</b> <span>Every figure respects what each person may see.</span>
              </li>
              <li>
                <ScrollText aria-hidden="true" /> <b>Audit logs</b> <span>Append-only history of who changed what, and when.</span>
              </li>
              <li>
                <FileLock2 aria-hidden="true" /> <b>Encrypted & isolated</b> <span>Secrets sealed, and each organisation walled off by the database itself.</span>
              </li>
              <li>
                <DatabaseBackup aria-hidden="true" /> <b>Backed up</b> <span>Backed up before every change, and every document version kept.</span>
              </li>
            </ul>
          </div>
        </section>

        {/* ---------- Final call ---------- */}
        <section className="px-final" aria-labelledby="px-c-h">
          <div className="px-wrap px-final-in" data-reveal>
            <h2 id="px-c-h" className="px-h2">Ready when your team is</h2>
            <p className="px-sub">Sign in with your organisation's code, or the link your administrator sent you.</p>
            <button type="button" className="px-btn px-accent" onClick={toSignIn}>
              Sign in to your workspace <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <footer className="px-foot">
        <div className="px-wrap px-foot-in">
          <span className="px-brand">
            <LogoMark small />
            <span>
              {BRAND.productName} · © {new Date().getFullYear()} · v{version}
            </span>
          </span>
          <nav aria-label="Footer">
            <a href="#features" onClick={to("features")}>
              Features
            </a>
            <a href="#security" onClick={to("security")}>
              Security
            </a>
            {BRAND.supportEmail && <a href={`mailto:${BRAND.supportEmail}`}>Help</a>}
          </nav>
          <span className="px-foot-by">{BRAND.poweredBy}</span>
        </div>
      </footer>
    </div>
  );
}

/** A fact about PMS that counts up when it comes into view. @param {{ to: number; label: string; suffix?: string }} p */
function Fact({ to, label, suffix = "" }) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  const n = useCountUp(ref, to);
  return (
    <div className="px-fact" ref={ref}>
      <b className="px-num">
        {n}
        {suffix}
      </b>
      <span>{label}</span>
    </div>
  );
}

/** Light → dark → futuristic. The page follows the device until someone picks; signing in applies their own choice. */
function ThemeToggle() {
  const [theme, setTheme] = useState(landingTheme);
  const next = { light: "dark", dark: "futuristic", futuristic: "light" }[theme];
  const label = { light: "Light", dark: "Dark", futuristic: "Futuristic" };
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Orbit;
  return (
    <button type="button" className="px-icon-btn" aria-label={`Theme: ${label[theme]}. Switch to ${label[/** @type {keyof typeof label} */ (next)]}`} onClick={() => setTheme(cycleTheme(theme))}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced";

/** Pauses every animation on the page while the tab is hidden. @param {import("react").RefObject<HTMLElement | null>} ref */
function usePaused(ref) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => el.classList.toggle("px-paused", document.hidden);
    document.addEventListener("visibilitychange", on);
    on();
    return () => document.removeEventListener("visibilitychange", on);
  }, [ref]);
}

