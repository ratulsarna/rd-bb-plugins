import { definePluginApp, experimental_THREAD_ACTION_GROUPS, experimental_useSidebarThreads } from "@get-bb/plugin-sdk/app";
import { BringIn, bringIn } from "./src/bring-in";
import { SeatsBar, Speaker, Steps } from "./src/seats";
import { PROVIDER_ID } from "./src/wire";

export default definePluginApp((app) => {
  app.slots.experimental_threadAction({
    id: "bring-in",
    title: "Bring in others",
    icon: "council/council",
    group: experimental_THREAD_ACTION_GROUPS.open,
    placement: "header",
    useData: () => {
      const { threads } = experimental_useSidebarThreads();
      return new Map(threads.map((thread) => [thread.id, thread.providerId]));
    },
    item: ({ thread, data, navigate }) => {
      if (data.get(thread.id) === PROVIDER_ID || thread.isHidden || thread.archivedAt !== null) return null;
      return {
        label: "Bring in others",
        detail: "Talk this over with one or two more models",
        icon: "council/council",
        run: () => bringIn({ threadId: thread.id, environmentId: thread.environment?.id ?? null, navigate }),
      };
    },
  });
  app.slots.experimental_appOverlay({ id: "bring-in", component: BringIn });
  app.slots.messageDirective({ id: "council", component: Speaker });
  app.slots.messageDirective({ id: "council-steps", component: Steps });
  app.composer.customize({
    id: "seats",
    scopes: ["thread", "new-thread"],
    banners: [{ id: "seats", chrome: "bare", component: SeatsBar }],
  });
});
