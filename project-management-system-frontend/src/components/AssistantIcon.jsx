import yamuraiAi from "../assets/yamurai-ai.png";

/**
 * The assistant's icon: Yamurai's red "ai" tile, the logo's own artwork (BRAND.assistantName is Yamurai). Takes the
 * props a lucide icon takes (size, className, aria-*), so it can stand in for one: the button that opens the panel,
 * the panel's badge, and the assistant's places in Settings and on the platform page. Decoration: the name is always
 * written beside it, so it has no text of its own unless given a title.
 * @param {{ size?: number | string; className?: string; title?: string }} props
 */
function AssistantIconBase({ size = 24, className = "", title }) {
  return <img src={yamuraiAi} width={size} height={size} className={`assistant-icon ${className}`.trim()} alt={title ?? ""} aria-hidden={title ? undefined : true} draggable={false} />;
}

/** For places typed to take a lucide icon. */
export const AssistantIcon = /** @type {import("lucide-react").LucideIcon} */ (/** @type {unknown} */ (AssistantIconBase));
export default AssistantIcon;
