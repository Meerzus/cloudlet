"use client";

import type { CommandAction, ReactCloudletController } from "@cloudlet/toast";
import type { NotificationCenterController, NotificationCenterStoredEntry } from "@cloudlet/toast/center";
import type { ReactNode } from "react";

type Props = { controller: ReactCloudletController; center: NotificationCenterController<ReactNode> };

function track(controller: ReactCloudletController): CommandAction {
  return {
    kind: "command",
    label: "Track",
    run: () => {
      controller.show({ title: "Your cloud is over the hills", kind: "success" });
    },
  };
}

/** For `persist.revive` of the center: storage keeps the label of the button, this gives its command back. */
export function reviveDelivery(controller: ReactCloudletController, stored: NotificationCenterStoredEntry) {
  return stored.data === "cloud-delivery" ? { action: track(controller) } : undefined;
}

export function KeepAcrossReloads({ controller, center }: Props) {
  const order = () =>
    controller.show({
      title: "A cloud is on its way",
      description: { kind: "text", text: "It drifts in by tonight." },
      action: track(controller),
      data: "cloud-delivery",
    });
  return (
    <div className="flex flex-wrap justify-center gap-2 text-sm">
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={order}>
        Order a cloud
      </button>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => center.open()}>
        Open the center
      </button>
    </div>
  );
}
