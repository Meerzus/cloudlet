"use client";

import type { ReactCloudletController } from "@cloudlet/toast";
import type { NotificationCenterController } from "@cloudlet/toast/center";
import type { ReactNode } from "react";

type Props = { controller: ReactCloudletController; center: NotificationCenterController<ReactNode> };

export function Connected({ controller, center }: Props) {
  return (
    <div className="flex flex-wrap justify-center gap-2 text-sm">
      <button
        type="button"
        className="rounded-md border px-3 py-1.5"
        onClick={() =>
          controller.show({
            title: "sunset.jpg is in the cloud",
            description: { kind: "text", text: "Added to your album." },
          })
        }
      >
        Upload a photo
      </button>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => center.open()}>
        Open the center
      </button>
    </div>
  );
}
