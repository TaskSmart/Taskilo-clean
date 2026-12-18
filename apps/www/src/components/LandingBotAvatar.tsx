import { useId } from "react";

const avatarRoles = {
  "chief-of-staff": ["chief", "forti"],
  "sales-outbound": ["sales", "ember"],
  "inbox-manager": ["inbox", "bleuy"],
  "account-manager": ["account", "mochi"],
  "talent-scout": ["talent", "ripple"],
  "expense-manager": ["expense", "sunny"],
  "bug-triage": ["bugs"],
  "coding-agent": ["oyama"],
  "paid-media": ["luna"],
  "research-companion": ["sprout"],
} as const;

const avatarByBot = new Map(
  Object.entries(avatarRoles).flatMap(([role, ids]) =>
    [`taskilo/${role}`, ...ids].map((id) => [id, role] as const),
  ),
);

export function LandingBotAvatar({
  botId,
  size = 38,
  className,
  animated = false,
}: {
  botId: string;
  size?: number;
  className?: string;
  animated?: boolean;
}) {
  const id = useId();
  const avatar = avatarByBot.get(botId) ?? "default";
  const source = `/brand/echo/${avatar}.svg`;

  if (animated) {
    // Astro renders each roster card in a separate React root.
    const maskId = `face-${avatar}-${id}`;
    const wink =
      avatar === "inbox-manager" || avatar === "account-manager" || avatar === "coding-agent";
    return (
      <svg
        viewBox="-6 -14 112 112"
        width={size}
        height={size}
        className={className}
        data-face={avatar}
        style={{ flexShrink: 0 }}
        aria-hidden="true"
        focusable="false"
      >
        <mask id={maskId} maskUnits="userSpaceOnUse" x="-6" y="-14" width="112" height="112">
          <rect x="-6" y="-14" width="112" height="112" fill="white" />
          {avatar !== "talent-scout" && avatar !== "default" && (
            <use href={`${source}#bot-details`} />
          )}
          <use className="bot-mouth" href={`${source}#bot-mouth`} />
          <g className="landing-bot-avatar__eyes">
            <use className="bot-gaze" href={`${source}#bot-eyes`} />
            {avatar !== "paid-media" && (
              <g
                className="bot-delight"
                opacity="0"
                transform={avatar === "expense-manager" ? "translate(3 -3)" : undefined}
              >
                {wink && <rect x="23.2" y="36" width="8.6" height="18" rx="4.3" fill="black" />}
                <path
                  d={wink ? "M51 46q6 -9 12 0" : "M22 46q6 -9 12 0M51 46q6 -9 12 0"}
                  stroke="black"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                  fill="none"
                />
              </g>
            )}
          </g>
        </mask>
        <use href={`${source}#bot-body`} mask={`url(#${maskId})`} />
      </svg>
    );
  }

  return (
    <img
      src={source}
      alt=""
      width={size}
      height={size}
      style={{ flexShrink: 0 }}
      className={className}
    />
  );
}
