import { definePluginApp } from "@get-bb/plugin-sdk/app";
import {
  MachineStatsBannerDetails,
  MachineStatsBannerSummary,
  MachineStatsCardSection,
  MachineStatsInfoSection,
  useMachineStatsBannerVisible,
} from "./ui/MachineStatsView";

export default definePluginApp((app) => {
  app.slots.experimental_threadContextItem({
    id: "machine-stats",
    title: "Machine stats",
    group: "4_machine",
    order: 10,
    banner: {
      summary: MachineStatsBannerSummary,
      details: MachineStatsBannerDetails,
      useVisible: useMachineStatsBannerVisible,
    },
    card: {
      section: MachineStatsCardSection,
    },
  });

  app.slots.experimental_threadInfoSection({
    id: "machine-stats-info",
    group: "4_machine",
    order: 10,
    component: MachineStatsInfoSection,
  });
});
