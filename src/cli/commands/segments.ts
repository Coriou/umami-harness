import { renderSegments } from "../../report/render.js";
import type { CommandDef } from "../command.js";

export const segments: CommandDef = {
  name: "segments",
  summary: "the website's saved segments and cohorts, and whether --segment applies each",
  synopsis: "",
  options: [],
  async run({ harness }) {
    const data = await harness.segments();
    return { data, text: renderSegments(data) };
  },
};
