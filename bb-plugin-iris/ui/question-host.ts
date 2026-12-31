// bb's question form host: the option and submit shortcuts bb's own questions use, bound while a
// waiting picker is open. A bb without it (or the website) gets null, and the picker falls back to
// its own key handling. The SDK's hook throws before it touches React when the runtime lacks it, so
// a bb version either always has it or never does, and the hook order stays the same.
import { experimental_useQuestionFormHost } from "@get-bb/plugin-sdk/app";
import type { ExperimentalQuestionFormHost } from "@get-bb/plugin-sdk/app";

export type QuestionHost = ExperimentalQuestionFormHost;

export function useQuestionHost(): QuestionHost | null {
  try {
    const host = experimental_useQuestionFormHost();
    return host && typeof host.registerChoiceHandler === "function" ? host : null;
  } catch (e) {
    // Only "this bb has no such hook" means no host; anything else (a suspense promise) is React's.
    if (e instanceof Error) return null;
    throw e;
  }
}

/** Whether bb binds option keys here: only inside a pending interaction, where its map is filled. */
export function hostBindsKeys(host: QuestionHost | null): host is QuestionHost {
  return !!host && host.shortcuts.size > 0;
}
