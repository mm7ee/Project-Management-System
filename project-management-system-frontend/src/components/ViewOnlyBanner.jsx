import { useViewOnly, viewOnlyMessage } from "../data/viewOnly";
/** The notice along the bottom of every page while PMS is view-only. */
export default function ViewOnlyBanner() {
  const since = useViewOnly();
  if (!since) return null;
  return (
    <div className="view-only-banner" role="status">
      {viewOnlyMessage(since)}
    </div>
  );
}
