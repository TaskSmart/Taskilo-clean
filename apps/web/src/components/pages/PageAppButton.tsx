import { useLingui } from "@lingui/react/macro";
import { PAGE_WEB_APP_WINDOW, pageWebAppUrl } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { MonitorDown } from "lucide-react";
import { desktopBridge } from "../../lib/platform/desktop";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";

export function PageAppButton({ pageId }: { pageId: string }) {
  const { t } = useLingui();
  const boundSpace = useBoundSpaceId();
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t`Install app`}
      onClick={() => {
        const spaceId = boundSpace === undefined ? selectedSpaceId() : boundSpace;
        const url = pageWebAppUrl(pageId, spaceId);
        if (desktopBridge()) {
          // Electron denies this named popup and opens the URL in the system browser.
          window.open(url, PAGE_WEB_APP_WINDOW);
        } else {
          window.open(url, "_blank", "noopener");
        }
      }}
    >
      <MonitorDown strokeWidth={1.5} />
    </Button>
  );
}
