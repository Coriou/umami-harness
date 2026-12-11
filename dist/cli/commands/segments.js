import { renderSegments } from "../../report/render.js";
export const segments = {
    name: "segments",
    summary: "the website's saved segments and cohorts, and whether --segment applies each",
    synopsis: "",
    options: [],
    async run({ harness }) {
        const data = await harness.segments();
        return { data, text: renderSegments(data) };
    },
};
