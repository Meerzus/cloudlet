"use client";

import type { ReactCloudletController } from "@cloudlet/toast";
import type { NotificationCenterController } from "@cloudlet/toast/center";
import type { ReactNode } from "react";

type Props = { controller: ReactCloudletController; center: NotificationCenterController<ReactNode> };

const SHAPES = ["Cumulus", "Cirrus", "Stratus"];

export function GroupedForecasts({ controller, center }: Props) {
  const sendThree = () => {
    for (const shape of SHAPES) {
      controller.show({
        title: `${shape} spotted`,
        description: { kind: "text", text: "Logged in your sky journal." },
        group: "Sky journal",
      });
    }
  };
  return (
    <div className="flex flex-wrap justify-center gap-2 text-sm">
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={sendThree}>
        Spot three clouds
      </button>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => center.open()}>
        Open the center
      </button>
    </div>
  );
}
