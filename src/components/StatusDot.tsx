import { STATUS_CONFIG, StatusKey } from "./types";

export function StatusDot({ status, pulse }: { status: StatusKey; pulse: boolean }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span role="img" aria-label={`Status: ${status}`} className="relative flex h-2.5 w-2.5">
      {pulse && <span className={`absolute inline-flex h-full w-full rounded-full ${cfg.dot} opacity-50 animate-ping`} />}
      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${cfg.dot}`} />
    </span>
  );
}
