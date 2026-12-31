// iris_ask's labels: bb shows "Waiting: <title>" while the picker waits and "Answered: <title>"
// after, and refuses a request whose label is over 80 characters. A title of up to 120 is
// accepted, so a long one is cut at a word to fit.

/** bb's limit on a pending interaction's label. */
export const ASK_LABEL_MAX = 80;

function fit(prefix: string, title: string): string {
  const whole = `${prefix}${title}`;
  if (whole.length <= ASK_LABEL_MAX) return whole;
  const room = title.slice(0, ASK_LABEL_MAX - prefix.length - 1);
  const atWord = room.replace(/\s+\S*$/, "");
  return `${prefix}${(atWord.length >= room.length / 2 ? atWord : room).trimEnd()}…`;
}

export function askLabels(title: string): { pending: string; completed: string } {
  return { pending: fit("Waiting: ", title), completed: fit("Answered: ", title) };
}

// iris_ask's tool definition stays small. Antigravity (agy) loads every tool of the MCP server bb gives it up
// front, and once a session's tools pass about 20,000 bytes it leaves out the largest ones; a left-out tool
// cannot be called at all. The other limits (sizes, minutes, one of source, react or html) are checked when the
// tool runs, and how to write a picker is in ASK_INSTRUCTIONS, which bb sends as text outside that budget.
export const ASK_DESCRIPTION =
  "Waiting picker for a rich choice (mockups, weights, table, plan); returns JSON. Plain questions use ask mode.";

export const ASK_PARAMETERS = {
  type: "object",
  properties: {
    title: { type: "string", description: "Question" },
    source: { type: "string", description: "Iris markup" },
    html: { type: "string", description: "HTML page" },
    react: { type: "string", description: "iris-react TSX" },
    timeoutMinutes: { type: "integer", description: "Minutes, default 60" },
  },
  required: ["title"],
  additionalProperties: false,
};
