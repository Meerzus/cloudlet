"use client";

import type { ReactCloudletController } from "@cloudlet/toast";
import type { NotificationCenterController } from "@cloudlet/toast/center";
import type { ReactNode } from "react";

type Props = { controller: ReactCloudletController; center: NotificationCenterController<ReactNode> };

export function FormInNotification({ controller, center }: Props) {
  const ask = () =>
    controller.show({
      title: "A cloud asks where to drift",
      action: {
        kind: "form",
        label: "Send",
        fields: [{ name: "place", kind: "text", label: "Where to", required: true }],
        run: ({ values }) => {
          // `center: true`: the answer goes to the center too, at once while it is open.
          controller.show({ title: `Drifting to ${values.place}`, kind: "success", center: true });
        },
      },
    });
  return (
    <div className="flex flex-wrap justify-center gap-2 text-sm">
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={ask}>
        Ask a cloud
      </button>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => center.open()}>
        Open the center
      </button>
    </div>
  );
}
